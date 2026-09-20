# Realtime

The collaboration protocol, its budgets, and how it scales.

## Wire format

One WebSocket per room, two interleaved channels:

- **Binary frames** — the standard y-protocols stream (sync step 1/2/update, awareness). First byte is a tag (`SYNC=0`, `AWARENESS=1`, `SNAPSHOT=2`, `RESYNC_REQUEST=3`) as defined in `@playground/shared/realtime/protocol.ts`.
- **Text frames** — the JSON control plane: presence patches, presenter baton, editing mode, media requests, WebRTC signalling, chat.

The handshake is symmetric: client and server each send sync step 1 on connect, so a late joiner receives existing history (this exact asymmetry shipped as a bug once — client step 1 is not optional). Frames arriving while a room loads are buffered and replayed (`apps/realtime/src/index.ts`), because the client's first sync lands before the room's listeners exist.

## Authentication

1. `apps/web` mints an HS256 token bound to **one room**, 2 minutes TTL, after a full database authorization check.
2. The socket URL carries `?token=&room=`. `authenticate()` verifies the signature **and** re-resolves membership from the database, and asserts the token's organization matches — so a valid-signature replay across tenants or rooms fails closed.
3. Capability-relevant changes (baton, editing mode, role updates) trigger re-resolution; clients get an `access:changed` frame rather than discovering a silent 403.

Origin allow-listing is enforced on upgrade (browsers don't apply CORS to WebSockets). Production refuses to start without an explicit list.

## Presence budget

The volume problem is cursors: 60 Hz × 100 participants = 6,000 msgs/s per room, naively. The budget (`REALTIME_BUDGET`):

- Client publishes at ≤ **20 Hz** (leading-edge throttle in `RealtimeClient.updatePresence`).
- Server **coalesces** patches into one broadcast per 50 ms tick — one connection's repeated patch collapses to its latest.
- Hard server-side rate limits per connection (presence Hz, control msgs/s, update bytes/s, chat/10s), each covered by integration tests (a 200-frame flood must deliver < 60).
- Cursors are **never persisted** — verified by a test asserting the activity table's row count doesn't move during cursor traffic.

## Presenter & session control

The baton lives in Redis (`rt:presenter:<pgd>`) so it survives a process restart, and is mirrored into the DB as a durable fallback. Baton transfer re-resolves capabilities for both the old and new presenter and pushes `access:changed` — gaining the baton must visibly change what the client can do. On presenter disconnect the baton clears (a closed laptop must not lock a RESTRICTED room).

Follow mode (§18) matches the presenter's **visible world rectangle** into the follower's viewport (`matchRemoteViewport`), so a smaller screen sees the same content instead of a cropped copy.

## Persistence

Dirty documents snapshot on a **10 s debounce** plus a synchronous flush when the last connection leaves. A failed save re-arms rather than dropping work. Version checkpoints are written at most once per ten snapshot intervals. The save also refreshes the SQL projections (see DATABASE.md).

## Horizontal scaling

The server never assumes one process (§75): every binary frame is also published to a Redis pub/sub channel per room, tagged with the originating node id; peers apply relayed updates with the `'remote'` origin and never re-publish (no ping-pong loops). Presence TTLs live in Redis hashes with `PEXPIRE`, refreshed by a maintenance sweep. `REDIS_URL` is **required in production** for exactly this reason; without it the server runs single-process only and warns.

In-memory pub/sub backs local development so Redis is optional there — one code path, two backends.

## Reconnect (§56)

Clients reconnect with jittered exponential backoff; wake-on-visible and online events reset the attempt counter. Yjs retains local edits while offline; the sync handshake exchanges exactly the missing deltas on reconnect — nothing is re-sent, nothing is double-applied. Eviction (`4010`) and revocation (`4003`) do not auto-reconnect.

## WebRTC

Mesh P2P: the realtime server is a signalling relay only (it never inspects SDP). Peer creation is deterministic (lexicographically smaller connection id offers) to avoid double-offer deadlocks; roster reconciliation on every presence sync makes join/leave idempotent. One `RTCPeerConnection` per remote connection multiplexes camera and screen tracks. Video publishing is capped (`NEXT_PUBLIC_MESH_VIDEO_LIMIT`, default 8) — mesh is honest about its ceiling, and an SFU can replace it behind the same `WebRtcMesh` interface.
