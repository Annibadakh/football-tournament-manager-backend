#!/usr/bin/env bash
# Runs the API test suites in order against a real server.
# Needs: MySQL (migrated + seeded), Redis, an S3 emulator with the bucket, and the backend .env /
# environment (see tests/api/README.md). Starts the mock Razorpay/YouTube service and the API itself.
set -uo pipefail
cd "$(dirname "$0")/../.."

export API_PORT="${API_PORT:-5055}"
export API_URL="http://localhost:${API_PORT}/api/v1"
export API_LOG="${API_LOG:-/tmp/maidaan-api.log}"
MOCK_PORT=5098

node tests/api/mocks/mock-services.cjs > /tmp/maidaan-mocks.log 2>&1 &
MOCK_PID=$!
node tests/api/bootstrap.mjs || exit 1

PORT="$API_PORT" NODE_ENV=development \
  RAZORPAY_KEY_ID=rzp_test_localmock RAZORPAY_KEY_SECRET=local-key-secret \
  RAZORPAY_WEBHOOK_SECRET=local-webhook-secret RAZORPAY_API_URL="http://localhost:${MOCK_PORT}" \
  YOUTUBE_OEMBED_URL="http://localhost:${MOCK_PORT}/oembed" \
  RATE_LIMIT_MAX=10000 RATE_LIMIT_USER_MAX=20000 LIVE_RATE_LIMIT_PER_MINUTE=5000 AUTH_RATE_LIMIT_MAX=2000 \
  node server.js > "$API_LOG" 2>&1 &
API_PID=$!
trap 'kill $API_PID $MOCK_PID 2>/dev/null' EXIT

for _ in $(seq 1 30); do
  curl -sf "${API_URL}/health" > /dev/null && break
  sleep 1
done

status=0
for suite in tests/api/[0-9]*.mjs; do
  output=$(node "$suite" 2>&1)
  summary=$(echo "$output" | tail -1)
  echo "$(basename "$suite"): $summary"
  if ! echo "$summary" | grep -Eq '^([0-9]+)/\1 passed$'; then
    echo "$output" | grep -E '^FAIL|Error' | head -20
    status=1
  fi
done
exit $status
