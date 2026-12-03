# Deployment guide & runbook

How Maidaan runs on AWS (Mumbai), how to set it up the first time, deploy, roll back, back up and restore. Decisions: `docs/plans/phase-8-notifications-launch.md` (8C).

## What runs where
```
                 ┌──────────── one VM per environment (Docker Compose, deploy/) ────────────┐
 browser/app ──► │ web  (Caddy: HTTPS certs, the built web app, proxy for the API + sockets) │
                 │  └─► api     (Node API + Socket.IO, port 5000)                            │
                 │      worker  (queues: emails, notifications, live pushes, nightly cleanup)│
                 │      redis   (queues, caches, rate limits, Socket.IO between api/worker)  │
                 │      mysql   (staging only)                                               │
                 └──────────────────────────────────────────────────────────────────────────┘
 production database: Amazon RDS MySQL 8 · files: S3 · errors: Sentry · email: Gmail SMTP
```

| | Staging | Production |
|---|---|---|
| Web app | `https://staging.maidaanapp.live` | `https://maidaanapp.live` |
| API | `https://api.staging.maidaanapp.live` | `https://api.maidaanapp.live` |
| Server | Lightsail, Ubuntu 24.04, 2 GB RAM | EC2 `t4g.small` (or Lightsail 2 GB, see "Lightsail + RDS") |
| Database | MySQL container on the VM, nightly dump to S3 | RDS MySQL 8 `db.t4g.micro`, automatic backups |
| Razorpay | test keys | live keys (after KYC) |
| Deploys | `./deploy.sh staging` (branch `version-2`) | `./deploy.sh production vX.Y.Z` (a release tag) |

Files in `deploy/`: `docker-compose.yml`, `Caddyfile`, `env.staging.example`, `env.production.example`, `deploy.sh`, `run.sh` (one-off commands), `backup-mysql.sh`, `restore-mysql.sh`. The images come from `Dockerfile` in each repo.

---

## 1. One-time AWS and service setup

### 1.1 Production server and database (same VPC)
1. **EC2** (ap-south-1): Ubuntu 24.04 LTS, `t4g.small` (2 vCPU, 2 GB), 30 GB gp3 disk. Security group `maidaan-web`: inbound **22** (your IP only), **80**, **443/TCP**, **443/UDP** (HTTP/3).
2. **Elastic IP**: allocate and attach it to the instance.
3. **RDS**: MySQL **8.0**, `db.t4g.micro`, 20 GB gp3, Single-AZ (Multi-AZ later if needed), **not publicly accessible**, same VPC. Security group `maidaan-db`: inbound **3306 from `maidaan-web` only**.
   - Backups: retention **7 days** (point-in-time restore), backup window 21:00–21:30 UTC (02:30 IST), **deletion protection on**.
   - Parameter group (MySQL 8.0 family): `character_set_server = utf8mb4`, `collation_server = utf8mb4_0900_ai_ci`, `time_zone` left as UTC. Attach it and reboot once.
   - Master user: keep it for admin work only. The app gets its own user (step 2.4).
4. The app connects over TLS: `DB_SSL_RDS=true` in `.env.production` (Amazon's certificate bundle ships with the app).

**Lightsail + RDS**: if you prefer Lightsail for production too, enable *VPC peering* in Lightsail account settings and allow 3306 in the RDS security group from the Lightsail range `172.26.0.0/16`.

### 1.2 Staging server
Lightsail (Mumbai), Ubuntu 24.04, 2 GB plan, static IP attached. Networking tab: allow 22 (your IP), 80, 443 TCP, 443 UDP.

### 1.3 DNS (where `maidaanapp.live` is registered)
| Record | Type | Value |
|---|---|---|
| `maidaanapp.live` | A | production Elastic IP |
| `api.maidaanapp.live` | A | production Elastic IP |
| `staging.maidaanapp.live` | A | staging static IP |
| `api.staging.maidaanapp.live` | A | staging static IP |

Caddy gets the HTTPS certificates itself on the first request once DNS points at the server (ports 80 and 443 must be open).

### 1.4 S3 and IAM
- Files bucket per environment (e.g. `maidaan-files-prod`, `maidaan-files-staging`): private, CORS for the web origin (see the README, "File storage").
- Staging backups bucket (or a prefix): lifecycle rule **expire after 14 days** on `backups/staging/`.
- One IAM user per environment, with access to its own bucket only (plus the backup prefix for staging). Its keys go in that environment's `.env`.

### 1.5 Other services
- **Sentry** (free): create two projects, *Node.js* (`SENTRY_DSN`) and *React* (`VITE_SENTRY_DSN`). Set `SENTRY_ENVIRONMENT` per environment. Add an alert rule for new issues to your email.
- **Razorpay**: Webhooks → `https://api.<domain>/api/v1/payments/webhook`, events `payment.captured`, `order.paid`, `payment.failed`; the secret goes in `RAZORPAY_WEBHOOK_SECRET`.
- **Gmail**: an app password for `SMTP_PASS` (2-Step Verification must be on).
- **Google Places**: a server key restricted to the Places API (New) and the servers' IPs.
- **Uptime check** (e.g. UptimeRobot, free): `https://api.maidaanapp.live/api/v1/health` every 5 minutes, alert by email.

---

## 2. Prepare a server (once per VM)
```bash
# Docker (official repository)
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu && newgrp docker

# 2 GB swap so image builds never run out of memory
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# Code (both repos side by side)
sudo mkdir -p /opt/maidaan && sudo chown ubuntu /opt/maidaan && cd /opt/maidaan
git clone https://github.com/annibadakh/football-tournament-manager-backend.git
git clone https://github.com/annibadakh/football-tournament-manager-frontend.git
```
The repositories are private: use a GitHub fine-grained token with read access to the two repos (or a deploy key per repo) when cloning.

### 2.1 Environment file
```bash
cd /opt/maidaan/football-tournament-manager-backend/deploy
cp env.staging.example .env.staging        # production: env.production.example → .env.production
chmod 600 .env.staging
nano .env.staging
```
Fill every empty value. `JWT_ACCESS_SECRET`: `openssl rand -hex 48` (different per environment). The file never leaves the server and is git-ignored.

### 2.2 First deploy
```bash
./deploy.sh staging                         # tables (db:sync) + seed data (db:data); production: ./deploy.sh production v2.0.0
./run.sh staging npm run create:superadmin      # asks for name, email, password
```
Open the web app, log in as the superadmin, and follow "First data from the app" in `docs/06-setup-guide.md`.

### 2.3 Staging backups (cron)
```bash
crontab -e
30 2 * * * /opt/maidaan/football-tournament-manager-backend/deploy/backup-mysql.sh staging >> /var/log/maidaan-backup.log 2>&1
```

### 2.4 Production database user (once, before the first production deploy)
```bash
docker run --rm -it public.ecr.aws/docker/library/mysql:8.0 \
  mysql -h <rds-endpoint> -u admin -p --ssl-mode=REQUIRED
```
```sql
CREATE DATABASE maidaan CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER 'maidaan'@'%' IDENTIFIED BY '<strong password>' REQUIRE SSL;
GRANT ALL PRIVILEGES ON maidaan.* TO 'maidaan'@'%';
```
Put the endpoint and password in `.env.production` (`DB_HOST`, `DB_PASSWORD`).

---

## 3. Everyday operations

### Deploy
| Environment | Command | Notes |
|---|---|---|
| Staging | `./deploy.sh staging` | Latest `version-2` of both repos |
| Production | `git tag v2.1.0 && git push --tags` in **both** repos, then `./deploy.sh production v2.1.0` | Deploy a tag that has been on staging first |

`deploy.sh` checks out the ref in both repos, builds the images (tagged with both commits), starts Redis (and MySQL on staging), runs `db:sync` (tables, columns and indexes from the models; adds only) and `db:data` (pending data scripts, seed data included), restarts the app, and waits for `/api/v1/health`. It stops with a message if anything fails; the previous containers keep running until `up` succeeds.

Check that CI is green on GitHub before deploying.

### Roll back
```bash
./deploy.sh production v2.0.0      # the previous tag (or a commit)
```
`db:sync` only adds tables, columns and indexes, so older code runs on the newer schema. Data scripts don't run backwards: if one did something wrong, write a new data script that corrects it (take an RDS snapshot first).

### Before a risky change (production)
RDS console → the instance → *Actions → Take snapshot*, named after the release.

### Logs and status
```bash
cd /opt/maidaan/football-tournament-manager-backend/deploy
docker compose -p maidaan-production ps
docker compose -p maidaan-production logs --tail 200 -f api      # worker, web, redis
```
Errors with stack traces are in Sentry (filter by environment and release).

### One-off commands
`./run.sh <env> <command>`, e.g. `npm run db:check`, `npm run db:data:status`, `npm run create:superadmin`.

---

## 4. Backups and restore

| | How | Restore |
|---|---|---|
| Production DB | RDS automated backups (7 days, point-in-time) + manual snapshots before releases | RDS → *Restore to point in time* (creates a new instance) → set `DB_HOST` to the new endpoint → `./deploy.sh production <current tag>` |
| Staging DB | `backup-mysql.sh` nightly to S3 (kept 14 days) | `./restore-mysql.sh staging backups/staging/<file>.sql.gz` (asks to confirm) |
| Files | S3 (versioning optional on the bucket) | S3 console / versioning |
| Redis | Append-only file on the `redis-data` volume | Not needed: caches rebuild themselves; queued jobs survive restarts |
| Certificates | `caddy-data` volume | Caddy requests new ones automatically |

Test a restore on staging every few months.

## 5. Rotating secrets
Edit `deploy/.env.<env>`, then `./deploy.sh <env> <current ref>` (or `docker compose -p maidaan-<env> up -d` to only restart).

| Secret | Where to change it first | Effect of rotating |
|---|---|---|
| `JWT_ACCESS_SECRET` | `.env` | Everyone is logged out once |
| `DB_PASSWORD` | RDS console / `ALTER USER` | Update `.env` right after |
| AWS keys | IAM → new key → `.env` → delete the old key | None |
| `RAZORPAY_*` | Razorpay dashboard | Update the webhook secret on both sides |
| `SMTP_PASS` | Google account → app passwords | None |
| Sentry DSN | Sentry project settings | The web DSN is built in: redeploy |

## 6. Costs (rough, monthly)
Staging Lightsail 2 GB ≈ $12. Production EC2 `t4g.small` ≈ $13 + RDS `db.t4g.micro` ≈ $15 (free for 12 months on a new account) + storage/backups ≈ $3. S3 and data transfer: a few dollars at launch. Sentry, UptimeRobot: free tiers.

## 7. Troubleshooting
| Symptom | Fix |
|---|---|
| Browser shows a certificate error right after setup | DNS not pointing at the server yet, or ports 80/443 closed. `docker compose -p maidaan-<env> logs web` shows Caddy's certificate attempts |
| Deploy stops at "Health check failed" | `docker compose -p maidaan-<env> logs --tail 100 api` (usually a missing `.env` value: the API prints the list at start-up). Roll back with the previous tag |
| `Invalid environment configuration` in the API log | Fill the listed variables in `.env.<env>` |
| Live scores or notifications don't update instantly | `docker compose ... ps` (worker and redis running?); the app falls back to polling meanwhile |
| Emails not arriving | Worker log; failed emails stay in Redis 7 days (`bull:email:failed`) |
| Disk full | `docker system df`, `docker image prune -a` (keeps running images) |
| Can't connect to RDS | Security group `maidaan-db` must allow 3306 from the server; `DB_SSL_RDS=true`; the user was created with `REQUIRE SSL` |
