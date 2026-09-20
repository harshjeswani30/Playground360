# Database

PostgreSQL via Prisma. 36 tables. This is a tour of the conventions and the load-bearing tables, not a column dump — `packages/db/prisma/schema.prisma` is the source of truth and is heavily commented.

## Conventions

- **Ids** are application-generated, prefixed, time-sortable strings (`pgd_…`, `usr_…`) from `@playground/shared`. Prefixed ids are self-describing in logs; time-sortability keeps B-tree inserts local.
- **Tenant scoping**: every tenant-owned row carries `organizationId`, so a single `WHERE` enforces isolation even if a join is written wrong.
- **Soft deletion** via `deletedAt` (filtered by the `notDeleted` spread, never by hidden middleware — visible intent beats magic). Exceptions: `audit_logs` is append-only, and `sessions`/`login_attempts` hard-delete because they are operational, not evidential.
- **Binary columns** (`Bytes`) hold Yjs snapshots. Helpers `toBytes`/`fromBytes` exist because TypeScript ≥5.7 types `Buffer` as `ArrayBufferLike` while Prisma wants `Uint8Array<ArrayBuffer>`.

## The tenancy spine

```
organizations ─┬─ organization_members ── users
               └─ workspaces ─┬─ workspace_members
                              └─ playgrounds ─┬─ playground_members
                                              ├─ canvas_objects (projection)
                                              ├─ documents / spreadsheets / presentations / code_projects
                                              ├─ files (→ S3) / folders
                                              ├─ comments / questions / chat_messages
                                              ├─ activity_events / audit_logs / versions
                                              ├─ assignments → assignment_submissions
                                              └─ ai_rules / ai_alerts / ai_summaries
```

Workspace **OWNER**s implicitly hold HOST in their org's playgrounds; ADMINs only when the workspace setting allows (§49). Every such escalation is auditable.

## Splitting CRDT state from SQL

The live canvas/sheet/code/deck state is a Yjs document. The database stores:

1. **The snapshot** (`canvasSnapshot`, per-app `snapshot`, per-file `snapshot`) — debounced writes from the realtime server (10 s + on-last-leave). Snapshots are how rooms restore.
2. **Query projections** — `canvas_objects` rows (bounds, z, assignee, preview) maintained by a diffing upsert in `savePlayground`; `documents.searchText`/`wordCount`; `presentation_slides` order; `code_files.content`. These exist so search, assignment and AI evidence queries never decode CRDT state.

> Code projects restore from the `content` columns, not per-file snapshots: a snapshot built from a separate doc cannot carry the project-level `files` map entry (see `apps/realtime/src/persistence.ts` — this exact bug shipped once and is documented there).

## Activity & audit (§28–§30)

- `activity_events` — the queryable stream. Routing (persist/feed/audit/ai) comes from the event catalogue in `@playground/shared`, not from per-call-site flags. Coalescable event types collapse repeated occurrences into one row with a bumped `count` (a minute of dragging ≠ 60 rows). `aiFlagged` marks events cited as alert evidence.
- `audit_logs` — security-relevant subset with before/after state, hashed IP and user agent. Nothing in the application updates or deletes from it.

## Version history (§31)

`versions` stores per-target monotonic checkpoints (`sequence`), created on an interval and at milestones — never per keystroke. Inline up to 512 KB; larger payloads get a `storageKey` for the worker to offload.

## Files

`files` rows are metadata; bytes live in S3/MinIO under `storageKey = <orgId>/playgrounds/<pgdId>/<fileId>-<name>`. The key is org-scoped so a leaked key cannot cross tenants. Status machine: `PENDING → READY | FAILED`, with `QUARANTINED` reserved for the scanning architecture.

## Auth tables

- `sessions` — database-backed so revocation is immediate (see ARCHITECTURE.md).
- `verification_requests` — only SHA-256 hashes of tokens are stored; raw tokens exist solely in the emailed link.
- `login_attempts` — per-email and per-hashed-IP counters driving credential-stuffing throttling; IPs are salted hashes, never raw.

## Seeded data

`packages/db/prisma/seed.ts` builds the Physics classroom: a teacher, three students, a full canvas (force diagram, assigned frames, sticky), a document, a live-formula spreadsheet, a 4-slide deck, a Python project, an assignment with AI monitoring, and two contrasting activity trails — Rahul builds incrementally, Aman bulk-imports. Seeded users are `@playground.local` and re-seeding deletes only that domain plus the seeded org slug, so it can never touch real data.
