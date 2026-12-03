#!/usr/bin/env bash
# Deploys one environment on this VM:  ./deploy.sh staging|production [git-ref]
#   git-ref: branch or tag to deploy (default: version-2). To roll back, deploy the previous tag.
# Steps: update both repos → build images → (staging) start MySQL → db:sync + db:data → restart → health check.
set -euo pipefail

ENVIRONMENT="${1:-}"
REF="${2:-version-2}"
case "$ENVIRONMENT" in staging | production) ;; *)
  echo "Usage: $0 staging|production [git-ref]" >&2
  exit 1
  ;;
esac

DEPLOY_DIR="$(cd "$(dirname "$0")" && pwd)"
BACKEND_DIR="$(cd "$DEPLOY_DIR/.." && pwd)"
ENV_FILE="$DEPLOY_DIR/.env.$ENVIRONMENT"
[ -f "$ENV_FILE" ] || { echo "Missing $ENV_FILE (copy env.$ENVIRONMENT.example)" >&2; exit 1; }

# Values compose needs for interpolation (domains, frontend folder)
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a
FRONTEND_DIR="${FRONTEND_DIR:-$BACKEND_DIR/../football-tournament-manager-frontend}"
export FRONTEND_DIR DEPLOY_ENV="$ENVIRONMENT"

checkout() {
  local dir="$1"
  git -C "$dir" fetch --tags --prune origin
  if git -C "$dir" rev-parse --verify --quiet "origin/$REF" > /dev/null; then
    git -C "$dir" checkout --quiet --detach "origin/$REF"
  else
    git -C "$dir" checkout --quiet --detach "$REF"
  fi
  echo "  $(basename "$dir"): $(git -C "$dir" log -1 --format='%h %s')"
}

echo "==> Code ($REF)"
checkout "$BACKEND_DIR"
checkout "$FRONTEND_DIR"
APP_VERSION="$(git -C "$BACKEND_DIR" rev-parse --short HEAD)-$(git -C "$FRONTEND_DIR" rev-parse --short HEAD)"
export APP_VERSION

PROFILE=()
[ "$ENVIRONMENT" = staging ] && PROFILE=(--profile local-db)
compose() { docker compose -p "maidaan-$ENVIRONMENT" -f "$DEPLOY_DIR/docker-compose.yml" --env-file "$ENV_FILE" "${PROFILE[@]}" "$@"; }

echo "==> Build ($APP_VERSION)"
compose build

echo "==> Data services"
compose up -d --wait redis $([ "$ENVIRONMENT" = staging ] && echo mysql)

echo "==> Database: structure (models) and data scripts"
compose run --rm --no-deps api npm run --silent db:sync
compose run --rm --no-deps api npm run --silent db:data

echo "==> Start"
compose up -d --remove-orphans api worker web

echo "==> Health check"
for _ in $(seq 1 30); do
  if curl -fsS "$PUBLIC_API_URL/api/v1/health" > /dev/null 2>&1; then
    echo "  $PUBLIC_API_URL is healthy ($APP_VERSION)"
    docker image prune -f > /dev/null
    exit 0
  fi
  sleep 4
done
echo "  Health check failed. Logs: docker compose -p maidaan-$ENVIRONMENT logs --tail 100 api" >&2
echo "  Roll back: $0 $ENVIRONMENT <previous tag or commit>" >&2
exit 1
