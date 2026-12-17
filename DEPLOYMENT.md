# Deploying Pluma

Pluma ships as **one container**: the Express API also serves the built React
client, so the browser talks to a single origin and session cookies are
first-party (no cross-site cookie problems, no CORS in production).

```
Browser ──HTTPS + WebSocket──▶ Render (load balancer, TLS)
                     └─▶ pluma container(s)  ──▶ MongoDB Atlas (replica set, backups)
                                              └─▶ Render Key Value (Redis: rate limits, caches,
                                                   Socket.IO fan-out, background job queue)
```

Each container runs the API, the realtime server (Socket.IO at
`/api/socket.io`) and, by default, the background job worker. Live messages
and notifications reach users connected to any instance through Redis.

## What you need

| Piece | Recommended | Why |
|---|---|---|
| App hosting | Render web service, `starter` plan, Singapore region | Always-on, zero-downtime deploys, health checks, TLS |
| Database | MongoDB Atlas (M0 free to try, M10+ for real traffic), Mumbai or Singapore | Managed replica set, backups, point-in-time restore |
| Redis | Render Key Value (in `render.yaml`), `noeviction` | Shared rate limits and caches, realtime fan-out across instances, durable job queue |

## One-time setup

1. **MongoDB Atlas**
   - Create a cluster and a database user with a strong generated password.
   - Network access: allow Render's outbound IPs (Render dashboard > service > Connect > Outbound), or `0.0.0.0/0` while testing.
   - Copy the `mongodb+srv://...` connection string and add `/pluma` as the database name.
2. **Render**
   - New > Blueprint, pick this repository. Render reads `render.yaml` and creates the web service and Key Value instance. `JWT_SECRET` and `AI_KEYS_ENCRYPTION_SECRET` are generated automatically.
   - In the service's Environment tab, paste the Atlas string into `MONGO_URI`. Optionally set `GOOGLE_CLIENT_ID` and `VITE_GOOGLE_CLIENT_ID` (same value) and `OPEN_LIBRARY_USER_AGENT`.
3. **Google sign-in (optional):** add the Render URL (and later your domain) to the OAuth client's authorised JavaScript origins.
4. **Custom domain (optional):** add it in Render, then set `PUBLIC_URL=https://your-domain`.

## Every deploy

Render builds the `Dockerfile`, then runs `npm run release` (pending migrations
and index creation) **before** the new version takes traffic, then switches
traffic once `/health/ready` passes. A failed release step aborts the deploy
and the old version keeps serving.

## Scaling out

- **More web instances:** raise the instance count in Render. Sessions are
  cookies verified by every instance, rate limits and caches live in Redis,
  and Socket.IO events cross instances through the Redis adapter.
- **Background jobs on their own:** set `JOB_WORKER_INLINE=false` on the web
  service and add the worker service sketched in `render.yaml`
  (`node src/worker.js`). Jobs (notification fan-out, account purge) retry
  five times with backoff and survive restarts.
- **Separate job Redis:** if the shared Redis must evict keys, point
  `JOBS_REDIS_URL` at a second instance set to `noeviction`.

## Monitoring

- `GET /metrics` serves Prometheus metrics (request latency by route,
  realtime connections, queued and failed jobs, Node runtime). It needs
  `Authorization: Bearer <METRICS_TOKEN>`; Render generates the token, and
  without one the endpoint is off in production.
- Requests slower than `SLOW_REQUEST_MS` (default 1000) are logged as warnings
  with their route, so slow endpoints show up in Render's logs.
- `npm run loadtest -- --p50 300 --p99 1500` (in `backend/`) fails when a
  latency budget is missed; `--only book,chapter` limits it to some scenarios.

## Run the production image locally

```powershell
# .env.prod needs JWT_SECRET and AI_KEYS_ENCRYPTION_SECRET (32+ random characters each)
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
# open http://localhost:8080
```

CI builds the same image on every pull request, runs the release step against a
real MongoDB, starts it with Redis and smoke-tests health, the web client,
the Content-Security-Policy and cookie-based sign-up.

## Operations checklist

- Atlas: enable continuous backups and test a restore before launch.
- Render: add a second instance (or autoscaling) once traffic needs it; see Scaling out.
- Point a Prometheus or Grafana Cloud scraper at `/metrics` with the token, and alert on p99 latency and failed jobs.
- Alerts: Render health check notifications plus Atlas alerts (connections, disk, slow queries).
- Rotate `JWT_SECRET` by redeploying with a new value (signs everyone out); `AI_KEYS_ENCRYPTION_SECRET` must not change without re-encrypting stored keys.
