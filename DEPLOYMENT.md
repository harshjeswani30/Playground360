# Deployment

Local development first, then production.

## Local development

```bash
cp .env.example .env          # working defaults for everything below
docker compose up -d          # Postgres 16, Redis 7, MinIO, Mailpit
pnpm install
pnpm db:push && pnpm db:seed  # schema + demo classroom
docker pull node:22-alpine python:3.12-alpine   # sandbox images (once)
pnpm dev
```

| Service | Port | Notes |
|---|---|---|
| web | 3000 | sign in with `teacher@playground.local` / `playground-demo-2026` |
| realtime | 3001 | health at `/health`, metrics at `/metrics` |
| code-runner | 3002 | health at `/health` |
| worker | 3003 | metrics at `/metrics` |

Useful extras: Mailpit (http://localhost:8025) reads verification/reset/invite emails; MinIO console (http://localhost:9001) shows uploaded files; `pnpm db:studio` opens Prisma Studio.

## Configuration that matters

`.env.example` documents every variable. The ones production **must** change — startup assertions reject the dev values:

- `AUTH_SECRET`, `REALTIME_SHARED_SECRET` (≥16 chars), `CODE_RUNNER_SECRET`
- `REALTIME_ALLOWED_ORIGINS` — explicit list, no wildcards
- `REDIS_URL` — required for multi-process realtime fan-out
- Real S3 credentials/bucket; real SMTP
- `AUTH_GOOGLE_ID`/`SECRET` if Google sign-in is enabled

## Production topology

```
        ┌─ CDN / ingress ─┐
        ▼                 ▼
   apps/web (Next)   apps/realtime (WS)
        │                 │
        │   ┌── Redis (pub/sub + presence) ──┘
        ▼   ▼
      PostgreSQL          MinIO / S3
        ▲
   apps/worker        apps/code-runner (internal only)
```

- **web** — stateless; scale horizontally behind your ingress. Set `NEXT_PUBLIC_REALTIME_URL` to the WS endpoint.
- **realtime** — scale to as many processes as you like; Redis pub/sub fans room traffic between them (see REALTIME.md). Sticky sessions are not required; reconnect handles re-homing.
- **code-runner** — must be reachable only from web (it authenticates with the shared secret but is otherwise a remote-code-execution service by design). Give it a Docker socket (or a remote Docker daemon) and the two language images.
- **worker** — one instance is enough; jobs are idempotent and interval-scheduled.
- **Postgres** — managed or self-run; connections from web (pooling), realtime and worker.
- **Storage** — any S3-compatible endpoint; bucket stays private.

### Build

```bash
pnpm build           # typechecks + next build + tsc for services
# services are plain Node ESM after build:
cd apps/realtime  && pnpm build && pnpm start
cd apps/code-runner && pnpm build && pnpm start
cd apps/worker     && pnpm build && pnpm start
```

Docker images per app are straightforward (node:22-alpine + `pnpm deploy --filter=<app> --prod`); a `Dockerfile` per service is intentionally left to the deployment environment rather than half-specified here.

### Migrations

Local development uses `prisma db push` for speed. For production use migrations:

```bash
pnpm --filter @playground/db exec prisma migrate deploy
```

### Sandbox preparation

Pre-pull the images the runner uses (`node:22-alpine`, `python:3.12-alpine`) on every runner host — the first run otherwise pays the pull. Adding a language = one entry in `apps/code-runner/src/languages.ts` plus its image.

### WebRTC

STUN-only by default (`NEXT_PUBLIC_STUN_URLS`). For users behind symmetric NAT, add a TURN server and set `TURN_URL` + `TURN_STATIC_SECRET` — time-limited HMAC credentials are minted per connection automatically.

## Operational checks

- `GET :3001/health` — realtime liveness incl. DB + pub/sub
- `GET :3002/health` — runner + docker daemon + supported languages
- `GET :3003/metrics` — worker job counters (Prometheus format)
- Logs are JSON lines in production (`LOG_PRETTY=false`), pretty in dev.

## Scaling notes

- Realtime rooms are small, independent units — process count scales with connection count; Redis is the only shared state.
- Cursor/presence traffic is budgeted (20 Hz, coalesced broadcasts) — see REALTIME.md for the numbers and the knobs.
- Document snapshots debounce at 10 s and diff-project to SQL, so write amplification is bounded regardless of edit rate.
- Video beyond ~8 publishers per room is the mesh ceiling today; the SFU growth path is behind the `WebRtcMesh` interface.
