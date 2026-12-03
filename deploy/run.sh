#!/usr/bin/env bash
# Runs a one-off command in the API image of an environment, e.g.
#   ./run.sh staging npm run db:data:status              (which data scripts have run)
#   ./run.sh production npm run create:superadmin        (interactive)
#   ./run.sh production npm run db:check                  (models vs database, changes nothing)
set -euo pipefail
ENVIRONMENT="${1:?Usage: $0 staging|production <command...>}"
shift
DEPLOY_DIR="$(cd "$(dirname "$0")" && pwd)"
ENV_FILE="$DEPLOY_DIR/.env.$ENVIRONMENT"
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a
export DEPLOY_ENV="$ENVIRONMENT" FRONTEND_DIR="${FRONTEND_DIR:-$DEPLOY_DIR/../../football-tournament-manager-frontend}"
APP_VERSION="$(docker compose -p "maidaan-$ENVIRONMENT" -f "$DEPLOY_DIR/docker-compose.yml" --env-file "$ENV_FILE" ps api --format '{{.Image}}' | sed 's/.*://')"
export APP_VERSION="${APP_VERSION:-dev}"
PROFILE=()
[ "$ENVIRONMENT" = staging ] && PROFILE=(--profile local-db)
# Interactive when run from a terminal (e.g. create:superadmin), plain otherwise (cron, scripts)
TTY=(-T)
[ -t 0 ] && TTY=(-it)
docker compose -p "maidaan-$ENVIRONMENT" -f "$DEPLOY_DIR/docker-compose.yml" --env-file "$ENV_FILE" "${PROFILE[@]}" \
  run --rm "${TTY[@]}" --no-deps api "$@"
