# Contributing

## Working in this codebase

```bash
pnpm install            # workspace setup
pnpm dev                # run everything (infra first: pnpm infra:up)
pnpm test               # 348 tests — needs docker compose up
pnpm typecheck          # all packages, zero errors expected
pnpm db:push            # after schema changes
pnpm db:seed           # reset demo data (only ever touches @playground.local)
```

Windows note: if `pnpm typecheck` fails with an `EPERM` on the Prisma query engine, a dev server is holding the DLL — stop `pnpm dev` processes and retry. It is a file lock, not a code problem.

## House rules

- **Everything routes through the shared packages.** New permission → `packages/shared` capability. New activity event → the catalogue (routing follows automatically). New realtime message → the protocol types. Duplicating these in a service is how drift starts.
- **Authorization lives in `packages/db`'s access layer.** A route/action resolves access there and asserts capabilities; it never trusts a client-supplied id or role. If you find yourself writing an inline membership query, you're probably bypassing a guard.
- **Honesty over demo-value (§66).** If a feature isn't wired, it says so in the UI or returns NOT_IMPLEMENTED — no fake buttons, no fake data outside the seed.
- **Tests are the bar for core logic.** Permissions, CRDT behaviour, the formula engine, the sandbox and the AI engine have real test suites; keep them green, and extend them when touching those areas.
- **Soft deletes** via `deletedAt` + the `notDeleted` spread. `audit_logs` stays append-only.
- **Comments explain constraints, not mechanics.** The codebase documents its platform quirks (Docker archive API, hijacked exec streams, TS buffer generics) where they were hit — keep that habit; the next reader is debugging at 2 a.m.

## Areas that welcome work

- Office-format import (DOCX/XLSX/PPTX → CRDT state) — the file pipeline exists; conversion doesn't.
- SFU-based video beyond the mesh ceiling.
- An LLM `AIProvider` (see AI_SUPERVISOR.md for the contract).
- Full-text search index over the existing projections.
- Mobile editing surface.

## Commit style

Conventional-ish, present tense, scoped when it helps: `realtime: coalesce presence patches per tick`. Small commits beat large ones; the build already enforces typecheck + tests.
