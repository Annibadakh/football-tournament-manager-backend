# API test suites

End-to-end checks that call a real running API: one file per phase, run in order (`01-identity` … `08b-caching`), about 520 checks in about a minute. CI runs them on every push (`.github/workflows/ci.yml`).

## What they need
| Piece | Locally | In CI |
|---|---|---|
| MySQL 8, migrated + seeded | your dev database or a throwaway one | `mysql:8.0` service |
| Redis | `redis-server` | `redis:7-alpine` service |
| S3 emulator with the bucket | `moto_server -p 5099` + `curl -X PUT localhost:5099/<bucket>` | same, installed with pip |
| Backend env | `.env` (+ `AWS_S3_BUCKET`, `S3_ENDPOINT=http://localhost:5099`, `AWS_ACCESS_KEY_ID=test`, `AWS_SECRET_ACCESS_KEY=test`, `REDIS_URL`) | workflow `env` |

`run-all.sh` starts the rest itself: the mock Razorpay + YouTube oEmbed service (`mocks/mock-services.cjs`, port 5098), the two test accounts (`bootstrap.mjs`: `owner@maidaan.test` / `Owner1234` superadmin and `organizer@maidaan.test` / `Organizer1`; refused in production), and the API on port 5055 (`API_PORT`) with its log in `API_LOG` (the suites read emailed codes from it, since SMTP is off).

## Run
```bash
npx sequelize-cli db:migrate && npx sequelize-cli db:seed:all
npm run test:api
```
Each suite prints `PASS`/`FAIL` lines and `N/N passed`; the runner prints one summary line per suite (with the failures) and exits non-zero if anything failed. A single suite: start the server as the runner does, then `node tests/api/05b-live.mjs`.

The suites create their own data with unique names, so they can run repeatedly against the same database. Use a test database: they add many tournaments, teams and users.
