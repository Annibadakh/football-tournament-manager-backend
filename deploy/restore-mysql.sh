#!/usr/bin/env bash
# Staging: restores a backup made by backup-mysql.sh. REPLACES the current database.
#   ./restore-mysql.sh staging backups/staging/maidaan-20270101-023000.sql.gz
set -euo pipefail
ENVIRONMENT="${1:?Usage: $0 staging <s3 key>}"
KEY="${2:?Usage: $0 staging <s3 key>}"
DEPLOY_DIR="$(cd "$(dirname "$0")" && pwd)"
set -a
# shellcheck disable=SC1090
. "$DEPLOY_DIR/.env.$ENVIRONMENT"
set +a
read -r -p "Replace the $ENVIRONMENT database with $KEY? Type the environment name to confirm: " answer
[ "$answer" = "$ENVIRONMENT" ] || { echo "Cancelled"; exit 1; }

docker run --rm -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY -e AWS_REGION \
  public.ecr.aws/aws-cli/aws-cli s3 cp "s3://$BACKUP_S3_BUCKET/$KEY" - |
  gunzip |
  docker exec -i "maidaan-$ENVIRONMENT-mysql-1" \
    sh -c 'exec mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"'
echo "Restored $KEY into $ENVIRONMENT"
