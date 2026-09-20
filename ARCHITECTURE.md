# Architecture

How the system fits together, and the reasoning behind the load-bearing decisions.

## The shape

```
 Browser (Next.js app)
   │  REST-ish server actions      signed realtime token (HS256, 2 min)
   ▼                                        │
 ┌─────────────┐   presigned PUT/GET        ▼
 │  apps/web   │◄──────────────► ┌──────────────────┐
 │ (Next 15)   │                 │  apps/realtime   │
 └─────┬───────┘                 │  (Yjs WS server) │
       │                          └────┬────────┬────┘
       │ execute (auth'd fetch)        │        │ debounced snapshots
       ▼                               │        ▼
 ┌──────────────┐   runs user code     │   ┌─────────┐
 │apps/code-    │◄─ per-run Docker ────┘   │Postgres │
 │runner        │   containers             └─────────┘
 └──────────────┘                             ▲
       ┌────────────┐  jobs (retention…)      │
       │apps/worker │─────────────────────────┘
       └────────────┘
```

State is split by its nature (§45):

- **Ephemeral** (cursors, viewports, speaking) lives in memory + a short-TTL Redis hash. It never touches PostgreSQL.
- **Collaborative documents** (canvas, sheet cells, code text, slides) live in Yjs CRDTs. The realtime server holds the live document, relays updates, and persists debounced snapshots.
- **Relational truth** (memberships, permissions, files, activity, audit) lives in PostgreSQL and is the only thing that authorizes anything.

## Decision: CRDT (Yjs) for collaborative state

Two people editing two properties of the same object must be non-conflicting. With per-object `Y.Map` entries, Yjs merges at the key level, so a move and a recolour converge without a server arbiter. A JSON-blob-per-document design would turn every edit into a whole-document conflict; an OT design would need a central sequencer and makes reconnect-after-offline strictly harder. The cost is that queries need a projection, which is why `savePlayground`/`saveCodeProject` maintain SQL rows (search, assignment, evidence) alongside the binary snapshot.

## Decision: capability-based authorization

Roles are just named bundles; every check resolves to `has(capability)` in `@playground/shared`. The same pure function runs in web actions, the realtime handshake and tests, so a permission cannot mean two things in two services. Two invariants are enforced centrally:

- **No self-escalation** — `canAssignRole` forbids granting at-or-above your own rank; hosts are immune only to themselves.
- **404 over 403 across tenants** — a cross-org probe confirms nothing (`assertSameOrganization`).

The realtime server **re-resolves capabilities from the database on connect** and on every capability-changing event (baton pass, editing-mode change). The signed token is an identity assertion, never the authority — a token minted two minutes ago for a since-removed member is useless.

## Decision: database sessions over JWTs

Removing a participant must take effect on their next request, not at token expiry. Auth.js v5's Credentials provider cannot issue database sessions, so credential sign-in is implemented in `apps/web/src/lib/auth/credentials.ts` writing the same `Session` row the adapter uses — Google and credentials end up indistinguishable to `auth()`.

## Decision: presence budget, not hope

Cursor traffic is the volume problem (§44): at 60 Hz × 100 participants a naive implementation is 6,000 msgs/s per room. The budget: clients throttle to 20 Hz (`REALTIME_BUDGET.presenceHz`), the server coalesces into one broadcast per 50 ms tick, and cursors are never persisted. The rate limits are enforced server-side (integration-tested with a 200-frame flood).

## Decision: app windows as overlays

Documents/spreadsheets/decks/code open as **viewport-anchored floating windows** over the canvas (§2, §14) — draggable, resizable, collapsible, several at once. The canvas paints each window's frame; the live editor is DOM. Rebuilding a rich-text editor on a 2D context would mean reimplementing caret/IME/a11y for no product gain.

## Decision: text editing through the DOM

Text objects and app windows use real `textarea`/`contenteditable`/CodeMirror surfaces positioned in screen space. The canvas skips the object being edited so the two never double-draw.

## Decision: sandbox = container per run

User code runs only in `apps/code-runner`, in a Docker container with: **no network**, memory/CPU/pids caps, a SIGKILL timeout, truncated output, bounded concurrency, and destruction with the run (§25). Files are delivered as an in-memory tar via the engine API (no host mounts — works identically on Linux/macOS/Windows). Three platform realities are documented inline: the archive API rejects read-only rootfs; this daemon extracts nothing into tmpfs; and ending a hijacked exec's stdin kills its stdout, so stdin is never attached (the SQL driver reads its script as argv).

Execution is **triggered with the live CRDT files** from the client. That is not a trust hole: the sandbox exists to run the caller's own code, and a participant with `code:execute` could paste the same content into the editor regardless. The DB copy serves persistence and audit.

## Decision: AI as an assistant with a deterministic core

The supervisor's evaluation core is a **deterministic signal engine** (`packages/ai`) — testable, dependency-free, and honest about thin evidence. LLM providers are a drop-in `AIProvider` implementation that improves *rule interpretation* only; verdict logic never varies by vendor. Findings are phrased as observations with evidence; only a human closes an alert (§34–§35).

## Event flow (§62)

```
user action → ActivityEvent → ┬─ realtime feed (live overlay)
                              ├─ activity_events (coalesced, deduped)
                              ├─ audit_logs (catalogue-flagged only)
                              └─ AI analyzer (on submission / manual)
```

One catalogue in `@playground/shared` decides routing for every consumer; adding an event type is a one-file change.

## Known gaps (honest, §66)

- **WebRTC mesh** tops out around ~8 video publishers (env-capped); an SFU is the growth path — the manager's interface was written so it drops in.
- **LLM providers** for rule interpretation are interface-complete but unregistered; the heuristic engine is the default.
- **Import of DOCX/XLSX/PPTX** into the editors is not wired; files are stored, listed and downloadable, but office-format conversion into CRDT state is future work.
- **Search** is SQL `ILIKE` over projections (documents, object previews) — sound, not yet an index.
- Mobile is viewer-quality: canvas editing is pointer-centric.
