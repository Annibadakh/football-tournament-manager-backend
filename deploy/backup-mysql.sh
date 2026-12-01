#!/usr/bin/env bash
# Staging: dumps the MySQL container to S3 (gzip). Run nightly from cron, e.g.
#   30 2 * * * /opt/maidaan/football-tournament-manager-backend/deploy/backup-mysql.sh staging >> /var/log/maidaan-backup.log 2>&1
# Keep 14 days with an S3 lifecycle rule on BACKUP_S3_PREFIX. Production uses RDS automated backups.
set -euo pipefail
ENVIRONMENT="${1:-staging}"
DEPLOY_DIR="$(cd "$(dirname "$0")" && pwd)"
set -a
# shellcheck disable=SC1090
. "$DEPLOY_DIR/.env.$ENVIRONMENT"
set +a
: "${BACKUP_S3_BUCKET:?set BACKUP_S3_BUCKET}"
KEY="${BACKUP_S3_PREFIX:-backups/$ENVIRONMENT}/maidaan-$(date -u +%Y%m%d-%H%M%S).sql.gz"

docker exec -i "maidaan-$ENVIRONMENT-mysql-1" \
  sh -c 'exec mysqldump --single-transaction --routines --triggers -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"' |
  gzip -9 |
  docker run --rm -i -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY -e AWS_REGION \
    public.ecr.aws/aws-cli/aws-cli s3 cp - "s3://$BACKUP_S3_BUCKET/$KEY"
echo "$(date -u +%FT%TZ) backup uploaded: s3://$BACKUP_S3_BUCKET/$KEY"
