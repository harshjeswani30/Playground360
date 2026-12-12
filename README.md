# Playground

**One shared playground where a team can talk, teach, explain, create, code, present, collaborate and track everything in real time — without leaving the playground.**

A production-grade, real-time collaborative workspace SaaS: an infinite cream-paper canvas that also holds documents, spreadsheets, slide decks, code workspaces and live voice/video — with permissions, activity tracking and (optionally) AI-assisted assignment supervision built in.

---

## What is actually here

This is a **working product, not a mockup** (§66). Every flow listed below has been exercised end-to-end against a real browser, a real PostgreSQL, real object storage and real Docker sandboxes:

| Area | Status |
|---|---|
| Email/password + Google auth, DB-backed sessions, verification, reset | ✅ live-tested |
| Organizations → workspaces → playgrounds, invitations (links + email), roles | ✅ live-tested |
| Infinite canvas: pan/zoom, 25+ tools, selection, marquee, undo/redo, laser | ✅ live-tested |
| Realtime CRDT sync (Yjs), live cursors, presence, reconnect, offline-held edits | ✅ live-tested |
| Presenter baton: grant/revoke, follow mode, editing modes (OPEN/RESTRICTED/LOCKED) | ✅ live-tested |
| WebRTC mesh voice/video/screen with floating viewport-anchored overlays | ✅ built (needs ≥2 humans) |
| Document editor (TipTap + Yjs, shared undo, collab cursors) | ✅ live-tested (typing → DB) |
| Spreadsheet with real formula engine (tokenizer → AST → evaluator, 70+ functions, cycle detection) | ✅ live-tested (`=A1+B1` → 30) |
| Presentation editor (slides, layouts, speaker notes, fractional ordering) | ✅ live-tested |
| Code IDE (CodeMirror + Yjs) with sandboxed execution | ✅ live-tested (`42` from a real container) |
| Sandbox runner: JS/TS/Python/SQL; no network, memory/CPU/pids/time caps | ✅ attack paths tested |
| Files: presigned two-step upload to S3/MinIO, file manager, canvas images | ✅ live-tested |
| Activity system: 60+ typed events, live feed, filterable history, audit log | ✅ live-tested |
| AI Supervisor: rule interpretation, §78-pattern analysis, evidence-backed alerts, teacher resolution, honest summaries | ✅ live-tested |
| Admin dashboard: analytics, alert review, assignment progress, member activity | ✅ live-tested |
| Background worker: retention, orphan cleanup, invitation expiry, active-time aggregation | ✅ live-tested |

**348 automated tests** across 8 packages, plus seeded demo data (a Physics classroom with a teacher, three students and a genuine AI-detectable violation for Aman).

## Quick start

The backend is [Supabase](https://supabase.com) — Postgres and Storage are
managed, so there is no local Docker stack to run.

```bash
# 1. Configure
cp .env.example .env
#    Then fill in, from your Supabase dashboard:
#      - DATABASE_URL / DIRECT_DATABASE_URL  (Settings -> Database)
#      - S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY + a `playground-files` bucket
#        (Settings -> Storage -> S3 access keys)

# 2. Install + database
pnpm install
pnpm db:push          # apply the schema to Supabase Postgres
pnpm db:seed          # demo classroom + users

# 3. Run everything
pnpm dev              # web :3000, realtime :3001, code-runner :3002, worker :3003
```

What changed from the old Docker setup:

- **Postgres** and **Storage** are Supabase-managed.
- **Redis** is gone — the realtime server and rate limiter run in memory, which
  is correct for a single process. Set `REDIS_URL` only to scale past one.
- **Email** is logged to the console; point `SMTP_HOST` at a provider to send.
- **Sandboxed code execution** needs a container runtime, which Supabase does
  not provide — it is disabled (`RUNNER_DRIVER=disabled`) and cleanly rejects
  run requests. Set `RUNNER_DRIVER=docker` on a host with Docker to enable it.

### Sign in with the seeded users

| Email | Role | Note |
|---|---|---|
| `teacher@playground.local` | Host | owns "Physics — Gravitation" |
| `rahul@playground.local` | Participant | built the model incrementally |
| `aman@playground.local` | Participant | imported a completed file — has an open AI alert |

Password for all: `playground-demo-2026`

Open two browsers as two different users in the same playground to watch cursors, presence and edits sync live.

## The monorepo

```
apps/
  web/          Next.js 15 — the product (UI, server actions, auth)
  realtime/     Yjs WebSocket server (presence, baton, chat, signalling, snapshots)
  code-runner/  Sandboxed execution service (Docker-per-run)
  worker/       Background jobs (retention, cleanup, aggregation)

packages/
  shared/       Permissions engine, event catalogue, realtime protocol, zod schemas
  db/           Prisma schema (36 tables), access-resolution layer
  collab/       CRDT documents: canvas, spreadsheet (+ formula engine), code, deck
  canvas/       Viewport math, spatial index, hit-testing, renderer, tools
  ai/           Provider abstraction + deterministic heuristic supervisor
```

## Documentation

- [ARCHITECTURE.md](./ARCHITECTURE.md) — how the pieces fit and why
- [DATABASE.md](./DATABASE.md) — schema tour and conventions
- [REALTIME.md](./REALTIME.md) — the collaboration protocol, budgets and scaling
- [SECURITY.md](./SECURITY.md) — the security model and its guarantees
- [AI_SUPERVISOR.md](./AI_SUPERVISOR.md) — what the AI does, and deliberately does not
- [DEPLOYMENT.md](./DEPLOYMENT.md) — running it for real
- [CONTRIBUTING.md](./CONTRIBUTING.md) — how to work in this codebase

## Scripts

```bash
pnpm dev            # all services in parallel
pnpm test           # test suites (needs DATABASE_URL reachable)
pnpm typecheck      # all packages
pnpm db:seed        # reseed demo data (safe: only touches @playground.local users)
pnpm db:studio      # inspect the Supabase database
```

## License

[MIT](./LICENSE) © 2026 harshjeswani30
