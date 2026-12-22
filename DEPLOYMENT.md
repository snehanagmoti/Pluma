# Deploying Pluma

Pluma ships as **one container**: the Express API also serves the built React
client, so the browser talks to a single origin and session cookies are
first-party (no cross-site cookie problems, no CORS in production).

The live setup runs entirely on **free tiers that need no credit card**, and
every piece of it is code: Terraform describes the infrastructure, GitHub
Actions builds, migrates, deploys and verifies each release.

```
                 GitHub (code, CI, image registry, scheduler)
                   │  push to main
                   ▼
   CI ── tests, lint, image smoke test
                   │  green
                   ▼
   Deploy ── build image once ─▶ ghcr.io/<owner>/pluma:<sha>
             migrate Atlas with that image (npm run release)
             tell Render to run that image ─▶ wait until live
             smoke test the live site ─▶ roll back if it fails

Browser ──HTTPS + WebSocket──▶ Render web service (free, Singapore)
                                 │  API + web client + realtime + jobs
                                 ├──▶ MongoDB Atlas M0 (free, Singapore)
                                 └──▶ Render Key Value (free): caches, rate limits, Socket.IO fan-out

Grafana Cloud (free) ── scrapes /metrics every 60 s, probes /health/ready
                        from 3 regions, dashboard, email alerts
GitHub Actions cron  ── POST /internal/jobs/... (chapter releases, model training)
```

## What runs where

| Piece | Service (free tier) | Managed by |
|---|---|---|
| App (API, web client, realtime, job worker) | Render web service, `free` plan | `infra/terraform/app.tf` |
| Cache, rate limits, realtime fan-out | Render Key Value, `free` | `infra/terraform/app.tf` |
| Database | MongoDB Atlas M0 (512 MB) | `infra/terraform/database.tf` |
| Metrics, uptime checks, dashboard, alerts | Grafana Cloud free | `infra/terraform/monitoring.tf` |
| Image registry, CI/CD, scheduler | GitHub (GHCR, Actions) | `.github/workflows/` |

Free-tier trade-offs, and how they are handled:

- **The free web instance sleeps after 15 idle minutes.** Grafana's scrape and
  uptime probe hit it every minute or two, which keeps it awake (one instance
  uses about 744 of the 750 free hours a month).
- **No pre-deploy hook on the free plan.** The deploy workflow runs migrations
  from CI with the exact image it is about to deploy.
- **The free Key Value is in-memory and can restart.** It only holds caches and
  rate-limit counters. Background jobs run in-process (`JOBS_DURABLE=false`)
  with retries, and recurring jobs are triggered from GitHub Actions, so a
  restart loses nothing important.
- **0.1 CPU.** Load shedding (see below) starts earlier on this plan
  (`SHED_MAX_IN_FLIGHT=60`), so a traffic spike gets quick "try again" answers
  instead of timeouts.
- **Atlas M0 has no fixed-IP allow list for Render's free plan**, so the
  database accepts TLS connections from anywhere, guarded by a 32-character
  generated password for an app user limited to the `pluma` database.

## One-time setup (about 15 minutes)

1. **Accounts** (all free, sign in with GitHub, no card):
   [Render](https://render.com), [MongoDB Atlas](https://www.mongodb.com/cloud/atlas/register),
   [Grafana Cloud](https://grafana.com/auth/sign-up).
2. **API credentials**, exported in the terminal you run Terraform from
   (never written to files):
   - Render: Account settings > API keys → `RENDER_API_KEY`.
   - Atlas: Organization > Access manager > Service accounts, role
     *Organization Project Creator* → `MONGODB_ATLAS_CLIENT_ID`, `MONGODB_ATLAS_CLIENT_SECRET`.
   - Grafana: a stack service-account token (`TF_VAR_grafana_auth`), a Cloud
     access policy token with integration management (`TF_VAR_grafana_connections_token`),
     and a Synthetic Monitoring token (`TF_VAR_grafana_sm_token`).
3. **Create everything.** Render can only create the web service from an image
   that already exists, so first let one green commit on `main` publish
   `ghcr.io/<you>/pluma` (the *Deploy* workflow's image job does this even
   before Render is connected), then make that package public: GitHub profile >
   Packages > `pluma` > Package settings > Change visibility > Public. The
   image holds only the API code, its packages and the built web client; no
   `.env` file or key is ever copied in. Then, in PowerShell:
   ```powershell
   cd infra/terraform
   copy terraform.tfvars.example terraform.tfvars   # fill in ids and URLs
   powershell -ExecutionPolicy Bypass -File .\apply.ps1   # asks for keys at hidden prompts
   ```
4. **Connect GitHub Actions** (Settings > Secrets and variables > Actions; create
   an environment named `production`):
   - Variables: `RENDER_SERVICE_ID` (`terraform output render_service_id`),
     `PUBLIC_URL` (`terraform output url`), optionally `GOOGLE_CLIENT_ID`.
   - Secrets: `RENDER_API_KEY`, `MONGO_URI` (`terraform output -raw mongo_uri`),
     `JOBS_TRIGGER_TOKEN` (`terraform output -raw jobs_trigger_token`).
5. **Google sign-in (optional, free, no card).** Without it the Google button
   is hidden and email sign-in works as usual.
   - In [Google Cloud console](https://console.cloud.google.com/), create a
     project, open *Google Auth Platform*, and fill in *Branding* (app name,
     support email). Under *Audience* choose *External* and publish the app;
     Pluma only asks for name, email and picture, so Google doesn't review it.
   - *Clients* > *Create client* > *Web application*. Under *Authorized
     JavaScript origins* add your public URL (`terraform output url`, no path)
     and `http://localhost:3000` for local runs. No redirect URI or client
     secret is needed: the browser gets a signed ID token and the API checks it.
   - Copy the client ID (it ends in `.apps.googleusercontent.com`; it is not
     a secret). Put it in `terraform.tfvars` as `google_client_id`, run
     `terraform apply`, and add it as the `GOOGLE_CLIENT_ID` Actions variable,
     then redeploy. Locally, set `GOOGLE_CLIENT_ID` in `backend/.env` and
     `VITE_GOOGLE_CLIENT_ID` in `client/.env`. New origins can take a few
     minutes to start working.
   - If someone signs in with Google using the email of an existing password
     account, the two are linked. Their old password is then removed and old
     sessions are ended, since nobody had proved they owned that email. They
     can set a new password in Settings.
6. **First deploy:** run the *Deploy* workflow once (Actions > Deploy > Run
   workflow), then make the `pluma` package public under your GitHub profile >
   Packages so Render can pull it.

## Every deploy

Merging to `main` runs CI; when it passes, *Deploy* builds one image tagged
with the commit, runs `npm run release` (pending migrations and indexes)
against Atlas with that image, asks Render to run it, waits until it is live,
and smoke-tests the public site (readiness, security headers, the web client,
auth on the API). If the smoke test fails it rolls Render back to the previous
deploy and marks the run failed.

## Reader simulation

`loadtest/reader-simulation.js` (k6) plays real reader sessions: home feed,
impression logging, opening a book, reading chapters with progress saves,
saving and liking, browsing the catalog, notifications and reading stats.
503 answers from load shedding are retried once after `Retry-After`, the way
the app does.

```powershell
# Local, large: seed readers, then start the API allowing many sign-ins from one machine
cd backend; npm run seed:scale -- --users 20000 --books 100000
$env:AUTH_RATE_LIMIT_PER_IP=100000; $env:LOGIN_RATE_LIMIT_PER_ACCOUNT=1000; $env:API_RATE_LIMIT_PER_MIN=100000; node src/index.js
k6 run -e PEAK_VUS=1000 loadtest/reader-simulation.js
```

Against the live site, run Actions > *Reader simulation* (tick *seed* the
first time). It uses the `cloud` profile, sized for the free tiers, and keeps
the k6 summary as an artifact. Results are in the README.

## Overload protection

`backend/src/middleware/loadShedder.js` watches event-loop delay and requests
in flight. Near saturation, feeds for readers without a cached list are served
from one shared trending list (brownout). Past the limit, requests get an
immediate `503` with `Retry-After: 2`; health checks, metrics, sign-in and the
job trigger are never shed. Before this, an overloaded process stopped
answering entirely and its database driver dropped the connection pool.

## Monitoring

- **Dashboard** "Pluma overview": requests, errors, shed requests, p50/p95/p99
  latency, slowest routes, event-loop lag, memory and CPU.
- **Alerts by email:** server errors above 5%, shedding above 2% for 10
  minutes (time to scale), p95 latency above 1.5 s, and the uptime check
  failing from the probe locations.
- `GET /metrics` needs `Authorization: Bearer <METRICS_TOKEN>`; without a
  token it is off in production.

## Scaling past the free tier

Change variables, not code: `render_plan = "starter"` (always on, full CPU),
then raise the instance count. Sessions are verified by every instance, rate
limits and caches are shared in Redis, and Socket.IO events cross instances
through the Redis adapter. For durable jobs, add a `noeviction` Redis as
`JOBS_REDIS_URL`, set `JOBS_DURABLE=true`, and optionally run
`node src/worker.js` as its own service. Atlas M10+ adds backups and private
networking (then allow-list Render's static outbound IPs instead of 0.0.0.0/0).
`render.yaml` remains as a click-to-deploy Blueprint for the paid setup.

## Run the production image locally

```powershell
# .env.prod needs JWT_SECRET and AI_KEYS_ENCRYPTION_SECRET (32+ random characters each)
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
# open http://localhost:8080
```

## Operations checklist

- Rotate `JWT_SECRET` by changing it in Terraform and applying (signs everyone
  out); `AI_KEYS_ENCRYPTION_SECRET` must not change without re-encrypting stored keys.
- Terraform state is local (`infra/terraform/terraform.tfstate`, git-ignored)
  and contains secrets: keep it private and backed up.
- Atlas M0 has no backups; export with `mongodump` before risky migrations.
