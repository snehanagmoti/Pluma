# Pluma

Pluma is a MERN reading, writing, and reader-community platform. It combines multi-book authoring, a persistent planning board and visual story canvas, a Story Bible, AI-assisted drafting and continuity tools, immersive reading, a real-book catalog, hybrid recommendations, direct messages, notifications, posts, and topic/fan-club channels.

## What is included

- Multiple private writing projects with autosave, explicit publishing, per-book Kanban plans, and per-book canvas state.
- LangChain-powered BYOK AI for OpenAI, Anthropic, and Gemini. Stored keys are encrypted with AES-256-GCM and are never returned in API responses.
- Story Bible entities for characters, locations, factions, items, snippets, and world rules; continuity audit, character chat, beta readers, relationship web, show-don't-tell review, focus mode, timeline branching, and scene weaving.
- Public-domain and bibliographic discovery through Open Library, with a curated Project Gutenberg fallback. External books are saved as snapshots in the user's library; copyrighted text is not copied into Pluma.
- A two-stage, zero-cost recommender: decayed implicit feedback from every reader action, candidates from popular, rising, item-item ("readers who shelved this also shelved"), followed-author and classic sources, interpretable ranking with diversity reranking and "Because you liked ..." explanations, A/B variants with impression logging, and a genre picker for new readers.
- Full-screen, chapter-oriented reader with durable progress, typography controls, keyboard navigation, and safe rich-text rendering.
- Social feed, likes, comments, follows, notifications, direct messages, book/topic groups, and discussion channels.
- Light, dark, and system themes.

## Architecture

```text
React client  <-- HTTP + Socket.IO (live messages, typing, notifications)
    |
Express API --- MongoDB (required system of record; chapters in their own collection)
    |  |
    |  +--- Open Library (cached, low-volume metadata discovery)
    |
    +--- Gemini / OpenAI / Anthropic (optional BYOK AI)
    +--- Redis (optional: cache, rate limits, realtime fan-out, BullMQ job queue)
    +--- Background jobs (in-process, or `npm run worker` as its own service)
    +--- Kafka + Python/Milvus service (optional high-scale semantic pipeline)
```

The core application requires only MongoDB. Redis, Kafka, Milvus, and the Python service are optional; the API has local cache/rate-limit fallbacks, runs background jobs in-process without Redis, and the main recommendation endpoint runs directly in Node.

Chapters are stored one document per chapter and saved one at a time with a version number, so two devices editing the same book get a clear conflict prompt instead of silently overwriting each other. Book view counts are batched in memory and written every few seconds. AI writing requests send only the current chapter; the API loads the rest of the manuscript from the database. This keeps local and small deployments free while leaving a scale-out path.

## Local setup

Prerequisites: Node.js 20.19+ (or 22.12+), npm, and MongoDB. Copy the example environment files first:

```powershell
Copy-Item backend/.env.example backend/.env
Copy-Item client/.env.example client/.env
```

Install and run the API:

```powershell
Set-Location backend
npm install
npm run dev
```

In another terminal, run the client:

```powershell
Set-Location client
npm install
npm start
```

Open `http://localhost:3000`. The Vite dev server proxies `/api` to the API, so the browser sees one origin just like production. The API exposes liveness and dependency-aware readiness checks at `http://localhost:5000/health/live` and `http://localhost:5000/health/ready`.

## AI setup and cost boundaries

AI is optional. Users can save their own provider key under **Settings > AI Models**, select models by task, and test the configuration. A server-level provider key can be supplied as a fallback. `AI_KEYS_ENCRYPTION_SECRET` should be a separate high-entropy production secret; if omitted, `JWT_SECRET` is used as the encryption root.

A ChatGPT, Codex, or Google consumer subscription is not an API credential and is not read by this app. Provider API quotas and billing are separate. Gemini's developer API may offer a free tier subject to Google's current limits; Pluma also works without AI keys.

## Real-book catalog policy

The live catalog proxy sends an identifying user agent, limits requested fields, caches results, times out upstream calls, and falls back to a curated public-domain collection. Open Library explicitly describes its APIs as low-volume, human-facing services; a high-traffic deployment should ingest its monthly data dumps into a local search index instead of increasing live API traffic. Project Gutenberg links are used for public-domain reading where available.

## Optional infrastructure

Start Redis only:

```powershell
docker compose up -d redis
```

Start Kafka for event streaming:

```powershell
docker compose --profile streaming up -d
```

Start Milvus and its dependencies for the optional semantic service:

```powershell
docker compose --profile semantic up -d
```

The Python service's base dependencies are in `ml_service/requirements.txt`; Kafka and Milvus adapters are separated into `ml_service/requirements-optional.txt`.

## Production checklist

- Use HTTPS behind a reverse proxy, set `TRUST_PROXY` to the number of proxies, and set `CLIENT_URLS` to exact allowed origins.
- Set `NODE_ENV=production`; the API then refuses to start with weak, placeholder or shared secrets.
- Store `JWT_SECRET`, `AI_KEYS_ENCRYPTION_SECRET`, database credentials, and provider keys in a secret manager; never commit `.env` files.
- Run MongoDB with authentication, automated backups, and replica-set/high-availability settings appropriate for traffic.
- Use Redis when running multiple API instances so rate limits and cache state are shared.
- Ingest Open Library dumps into a local index before operating the catalog at high traffic.
- Scrape `/metrics` (Prometheus, protected by `METRICS_TOKEN`) and add error reporting, uptime checks, and restore drills before a public launch.
- Put uploads behind object storage/CDN when user-uploaded media is introduced.

## Deployment

See [DEPLOYMENT.md](DEPLOYMENT.md). Production runs as a single Docker image (API + web client on one origin) on Render, with MongoDB Atlas and Redis. `render.yaml` describes the infrastructure.

## Authentication

Sessions use httpOnly, SameSite=Lax cookies: a 15-minute access token and a rotating refresh token stored hashed in MongoDB. Reusing an old refresh token revokes the session. Users can sign out of all devices, and changing a password signs out every other device. Scripts and API clients can send `X-Auth-Mode: bearer` to receive tokens in the response body instead.

## Tests, lint and CI

Every push and pull request runs `.github/workflows/ci.yml`: lint, tests and (for the client) a production build.

```powershell
# API: Jest + Supertest against an in-memory MongoDB (no local database needed)
Set-Location backend
npm run lint
npm test

# Web client: Vitest + React Testing Library
Set-Location ../client
npm run lint
npm test
```

## Large-scale data and load testing

`backend/scripts/seedScale.js` generates realistic synthetic data: Zipf-distributed book popularity, readers with genre preferences, library items, reading progress and implicit interactions. It only runs against a local database (or one explicitly allowed with `ALLOW_REMOTE_SEED=yes-i-understand`) and never with `NODE_ENV=production`.

```powershell
Set-Location backend
npm run seed:scale -- --users 20000 --books 100000 --saves 25   # ~2 minutes locally
npm run loadtest -- --connections 50 --duration 30              # API must be running
npm run seed:scale -- --reset                                   # remove only seeded data
```

Single API process on a laptop with that dataset (20k users, 100k books, ~1.4M activity rows), 50 concurrent connections of mixed traffic: about 140 requests/second, p99 under 0.8 s, zero errors. Book listings alone sustain about 670 requests/second. Scale further by running more API instances behind a load balancer with Redis enabled, so rate limits and recommendation caches are shared.

## Recommender: training and evaluation

The item-item model is retrained by a background job every `REC_TRAIN_EVERY_HOURS` (default 6), or on demand:

```powershell
Set-Location backend
npm run rec:train                          # rebuild the item-item model now (~13 s for 500k shelf rows)
npm run rec:eval -- --users 400 --k 24     # offline: hold out each reader's newest book, measure HitRate@24
npm run rec:report -- --days 7             # online: click-through per A/B variant from logged impressions
```

Offline evaluation on the seeded dataset (400 readers, newest shelved book held out, k = 24):

| Variant | HitRate@24 | MRR@24 |
|---|---|---|
| Trending only | 11.8% | 0.043 |
| Personalised, no item-item model | 13.3% | 0.027 |
| Personalised with item-item model (control) | 31.8% | 0.124 |
| Personalised with item-item model (treatment) | 31.8% | 0.127 |

Under load (50 connections, one API process, unique readers), personalised recommendations serve about 87 requests/second with p99 under 0.9 s.

## Writer and reader features

- **Scheduled chapters.** Authors set a release time per chapter. Until then readers don't see it (book outline, chapter API and cache). A sweeper job runs every minute, claims each due chapter atomically so several workers never double-notify, and notifies the author's followers and readers who saved the book in batches of 5,000.
- **Writer analytics** (`GET /api/books/:id/analytics`, author only). Readers, completion rate, reach and drop-off per chapter, 30 days of views, and the audience's favourite genres. Index-backed queries, cached for 5 minutes per book.
- **Reading goals and streaks** (`GET /api/reading/stats/summary`, `PUT /api/reading/stats/goal`). Streak days use the reader's own time zone and cost at most one write per reader per day. Badges and the year-in-books recap are computed from finished books.
- **Chapter history.** One revision per chapter every 10 minutes while writing, plus one before each restore; the newest 50 are kept.
- **EPUB export** (`GET /api/books/:id/export.epub`, author only). Streamed one chapter at a time, so memory stays flat for very long books; editor HTML is cleaned into well-formed XHTML.

## Database migrations

Run once per environment after deploying a change that needs it:

```powershell
node backend/scripts/migrations/001-backfill-book-status.js   # gives legacy books an explicit status
```

## Verification

```powershell
# Frontend production build
Set-Location client
npm run build

# Backend JavaScript syntax
Set-Location ..
$files = rg --files backend/src -g '*.js'
$files | ForEach-Object { node --check $_ }

# Optional Python service syntax
python -m py_compile ml_service/main.py ml_service/embeddings.py ml_service/milvus_client.py
```

The current implementation has also been exercised end-to-end against MongoDB for registration/authentication, multi-project persistence and ownership, planning and canvas persistence, publishing, library items, reading progress, catalog search, recommendations, social posting, messaging authorization, notifications, BYOK encryption/masking, and a live Gemini configuration check.
