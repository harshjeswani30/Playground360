# Security

The security model and its guarantees. The theme throughout: **the client is untrusted, the token is an identity not an authority, and the database is the arbiter.**

## Authentication

- Argon2id (OWASP params: 19 MiB, t=2, p=1) with automatic upgrade from the scrypt fallback on next sign-in. Missing hashes burn comparable time, so "no such account" and "wrong password" are indistinguishable in body *and* timing.
- Database-backed sessions — revocation (member removal, account disable, password reset) takes effect on the next request. Password reset invalidates every session.
- Verification/reset/invitation tokens: 128–256-bit randoms, **only SHA-256 hashes stored**; single-use with expiry; a new verification token invalidates the old link.
- Credential stuffing throttled per-email and per-hashed-IP from `login_attempts` (raw IPs are never stored; they are salted hashes).
- Enumeration safety: sign-up, reset and verification return identical outcomes whether or not an address exists.

## Authorization

- Capability-based (see ARCHITECTURE.md). Two central invariants, unit-tested:
  - **No self-escalation** — nobody grants a role at-or-above their own; hosts are immune to everyone but themselves.
  - **404 over 403 across tenants** — probing another organization's resource confirms nothing (`assertSameOrganization`).
- Every server action and route resolves access from the session **user id** via `@playground/db`'s access layer. A client-supplied user id, role or org id is never trusted anywhere.
- The realtime server re-resolves from the database on connect and on every capability-changing event. Forged-token tests (wrong secret, wrong room, wrong org, claimed-HOST-but-actually-participant) are in `apps/realtime/tests/realtime.test.ts`.

## Tenant isolation

Every tenant-owned row carries `organizationId`; storage keys are org-prefixed; signed URLs are minted only after a playground-scoped access check. Cross-tenant probes return 404.

## Code execution (§25)

User code runs **only** in `apps/code-runner`, in a per-run Docker container:

- **No network** (`NetworkMode: none` — integration-tested: a fetch fails).
- Memory / CPU / pids caps; SIGKILL on timeout (tested: infinite loop → exit 137, `timedOut: true`).
- Files delivered as an in-memory tar via the engine API — no host mounts, no shared filesystem.
- Output truncated per stream; concurrency bounded; the container is destroyed with the run, always, including error paths.
- Path safety validated on every file and the entry (`..`, absolute paths, backslashes rejected — tested).
- Bearer-secret auth on the runner; `RUNNER_DRIVER=disabled` fails every request honestly.

The runner must live on an internal network/port. Compensating controls for the (documented) absence of a read-only rootfs are in `apps/code-runner/src/docker-runner.ts`.

## Storage

Private bucket (anonymous deny applied by the compose setup). Browser uploads/downloads use short-lived presigned URLs scoped to org-namespaced keys. Uploads are gated by MIME-family allow-list (executables blocked) and size cap; completion HEAD-verifies size before the row goes READY.

## Web

- Security headers on every response (nosniff, DENY framing, strict-origin-when-cross-origin, Permissions-Policy limiting camera/mic/display-capture to self).
- Middleware does a shallow session-cookie check only — real authorization is always server-side.
- Zod validation on every boundary; Prisma for all queries (no string-built SQL).
- React rendering with untrusted content (chat, document text, file names) goes through React's escaping; canvas text is drawn on `<canvas>` (no DOM injection).

## Secrets

Nothing secret is hardcoded; `.env.example` ships dev placeholders only, and production startup assertions reject known-dev values (`REALTIME_SHARED_SECRET`, missing origin lists, missing `REDIS_URL`).

## What is deliberately *not* claimed

- Turn/multi-party media is unauthenticated relay only if you run your own TURN; the default deployment has none.
- Virus scanning for uploads is an architecture stub (`FileStatus.QUARANTINED` + scan job shape) — not implemented in this build.
- Rate limiting is per-instance in memory unless Redis is configured.
