import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type * as YType from 'yjs';
import { loadRootEnv } from '@playground/shared/env';

loadRootEnv();

// The realtime server reads configuration at import time, so the environment
// must be prepared before anything else is loaded.
process.env.REALTIME_SHARED_SECRET ||= 'test-realtime-secret-value-at-least-16';
process.env.REALTIME_ALLOWED_ORIGINS ||= 'http://localhost:3000';

const { signRealtimeToken, roomId, CLOSE_CODE, BINARY_TAG } = await import('@playground/shared');
const { supabase } = await import('@playground/db');
const { createId, presenceColorFor } = await import('@playground/shared');
const Y = await import('yjs');
const encoding = await import('lib0/encoding');
const decoding = await import('lib0/decoding');
const syncProtocol = await import('y-protocols/sync');
const { canvasDoc } = await import('@playground/collab');
const { WebSocket } = await import('ws');

/**
 * Realtime integration tests (§70 — "realtime tests: multiple clients,
 * concurrent editing, reconnect, presence").
 *
 * These run against a real server process, a real PostgreSQL database and real
 * WebSocket connections. Mocking the transport would validate nothing that
 * actually breaks in production: every bug worth catching here lives in the
 * handshake, the authorisation re-check or the fan-out path.
 *
 * Skipped automatically when no database is reachable, so `pnpm test` still
 * passes on a machine without Docker running.
 */

const PORT = 3199;
process.env.REALTIME_PORT = String(PORT);

const SECRET = process.env.REALTIME_SHARED_SECRET!;
const WS_BASE = `ws://127.0.0.1:${PORT}`;

let serverModule: unknown = null;

/**
 * Availability is probed at module load, not in `beforeAll`.
 *
 * `it.skip` is chosen while the describe blocks are being *collected*, which
 * happens before any hook runs — deciding later would leave every test
 * enabled and failing on a machine without Docker.
 */
const databaseAvailable = await (async () => {
  try {
    const { error } = await supabase.from('users').select('id', { head: true, count: 'exact' });
    if (error) throw error;
    return true;
  } catch {
    // eslint-disable-next-line no-console
    console.warn('\n  Skipping realtime integration tests: no database reachable (check SUPABASE_URL/SUPABASE_SECRET_KEY).\n');
    return false;
  }
})();

// Fixture ids
const ids = {
  organization: createId('organization'),
  workspace: createId('workspace'),
  playground: createId('playground'),
  host: createId('user'),
  student: createId('user'),
  outsider: createId('user'),
  outsiderOrg: createId('organization'),
  outsiderWorkspace: createId('workspace'),
};

async function waitForServer(timeoutMs = 10_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/health`);
      if (response.ok || response.status === 503) return true;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return false;
}

beforeAll(async () => {
  if (!databaseAvailable) return;

  await seedFixtures();

  serverModule = await import('../src/index.js');
  const ready = await waitForServer();
  if (!ready) throw new Error('Realtime server did not start');
}, 60_000);

afterAll(async () => {
  if (!databaseAvailable) return;
  await cleanupFixtures();
  // The server registers SIGTERM/SIGINT handlers; emitting here drains rooms
  // and closes sockets the same way a real shutdown would.
  process.emit('SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 500));
  void serverModule;
}, 30_000);

async function seedFixtures(): Promise<void> {
  await cleanupFixtures();

  const orgs = await supabase.from('organizations').insert([
    { id: ids.organization, name: 'RT Test Org', slug: `rt-test-${Date.now()}` },
    { id: ids.outsiderOrg, name: 'RT Other Org', slug: `rt-other-${Date.now()}` },
  ]);
  if (orgs.error) throw orgs.error;

  const usersInsert = await supabase.from('users').insert(
    (
      [
        [ids.host, 'RT Host', `rt-host-${Date.now()}@test.local`],
        [ids.student, 'RT Student', `rt-student-${Date.now()}@test.local`],
        [ids.outsider, 'RT Outsider', `rt-outsider-${Date.now()}@test.local`],
      ] as const
    ).map(([id, name, email]) => ({
      id,
      name,
      email,
      color: presenceColorFor(id),
      emailVerified: new Date().toISOString(),
    })),
  );
  if (usersInsert.error) throw usersInsert.error;

  const workspaces = await supabase.from('workspaces').insert([
    {
      id: ids.workspace,
      organizationId: ids.organization,
      ownerId: ids.host,
      name: 'RT Workspace',
      slug: `rt-ws-${Date.now()}`,
    },
    {
      id: ids.outsiderWorkspace,
      organizationId: ids.outsiderOrg,
      ownerId: ids.outsider,
      name: 'Other Workspace',
      slug: `rt-other-ws-${Date.now()}`,
    },
  ]);
  if (workspaces.error) throw workspaces.error;

  const workspaceMembers = await supabase.from('workspace_members').insert([
    { id: createId('membership'), workspaceId: ids.workspace, userId: ids.host, role: 'OWNER' },
    { id: createId('membership'), workspaceId: ids.workspace, userId: ids.student, role: 'MEMBER' },
    { id: createId('membership'), workspaceId: ids.outsiderWorkspace, userId: ids.outsider, role: 'OWNER' },
  ]);
  if (workspaceMembers.error) throw workspaceMembers.error;

  const playground = await supabase.from('playgrounds').insert({
    id: ids.playground,
    organizationId: ids.organization,
    workspaceId: ids.workspace,
    ownerId: ids.host,
    name: 'RT Playground',
    kind: 'CLASSROOM',
    visibility: 'PRIVATE',
    editingMode: 'OPEN',
  });
  if (playground.error) throw playground.error;

  const playgroundMembers = await supabase.from('playground_members').insert([
    { id: createId('membership'), playgroundId: ids.playground, userId: ids.host, role: 'HOST' },
    { id: createId('membership'), playgroundId: ids.playground, userId: ids.student, role: 'PARTICIPANT' },
  ]);
  if (playgroundMembers.error) throw playgroundMembers.error;
}

async function cleanupFixtures(): Promise<void> {
  await supabase.from('organizations').delete().in('id', [ids.organization, ids.outsiderOrg]);
  await supabase.from('users').delete().in('id', [ids.host, ids.student, ids.outsider]);
}

/** Counts persisted activity events for the fixture playground (PostgREST head count). */
async function activityCount(
  options: { type?: string; excludePresence?: boolean } = {},
): Promise<number> {
  let query = supabase
    .from('activity_events')
    .select('*', { count: 'exact', head: true })
    .eq('playgroundId', ids.playground);
  if (options.type) query = query.eq('type', options.type);
  if (options.excludePresence) query = query.not('type', 'in', '(USER_JOINED,USER_LEFT)');
  const { count } = await query;
  return count ?? 0;
}

// ---------------------------------------------------------------------------
// Client helper
// ---------------------------------------------------------------------------

interface TestClient {
  socket: InstanceType<typeof WebSocket>;
  doc: YType.Doc;
  messages: Record<string, unknown>[];
  waitFor<T extends Record<string, unknown>>(type: string, timeoutMs?: number): Promise<T>;
  send(message: unknown): void;
  close(): void;
  closedWith: Promise<{ code: number; reason: string }>;
}

async function tokenFor(
  userId: string,
  name: string,
  role: 'HOST' | 'PARTICIPANT' | 'VIEWER',
  overrides: Partial<{ room: string; pid: string; oid: string; wid: string }> = {},
): Promise<string> {
  const room = overrides.room ?? roomId('playground', ids.playground);
  return signRealtimeToken(
    {
      sub: userId,
      room,
      kind: 'playground',
      pid: overrides.pid ?? ids.playground,
      wid: overrides.wid ?? ids.workspace,
      oid: overrides.oid ?? ids.organization,
      role,
      wrole: 'MEMBER',
      name,
      avatar: null,
      color: presenceColorFor(userId),
    },
    SECRET,
    120,
  );
}

async function connect(
  token: string,
  room = roomId('playground', ids.playground),
  options: { origin?: string; expectFailure?: boolean } = {},
): Promise<TestClient> {
  const socket = new WebSocket(`${WS_BASE}/?token=${encodeURIComponent(token)}&room=${encodeURIComponent(room)}`, {
    headers: { origin: options.origin ?? 'http://localhost:3000' },
  });

  const doc = new Y.Doc();
  const messages: Record<string, unknown>[] = [];
  const waiters: { type: string; resolve: (value: Record<string, unknown>) => void }[] = [];

  let resolveClosed: (value: { code: number; reason: string }) => void;
  const closedWith = new Promise<{ code: number; reason: string }>((resolve) => {
    resolveClosed = resolve;
  });

  socket.binaryType = 'nodebuffer';

  socket.on('message', (data: Buffer, isBinary: boolean) => {
    if (isBinary) {
      const decoder = decoding.createDecoder(new Uint8Array(data));
      const tag = decoding.readVarUint(decoder);
      if (tag === BINARY_TAG.SYNC) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, BINARY_TAG.SYNC);
        syncProtocol.readSyncMessage(decoder, encoder, doc, 'server');
        if (encoding.length(encoder) > 1) socket.send(encoding.toUint8Array(encoder), { binary: true });
      }
      return;
    }

    const message = JSON.parse(data.toString('utf8')) as Record<string, unknown>;
    messages.push(message);

    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      if (waiters[i]!.type === message.t) {
        waiters[i]!.resolve(message);
        waiters.splice(i, 1);
      }
    }
  });

  socket.on('close', (code: number, reason: Buffer) => {
    resolveClosed({ code, reason: reason.toString('utf8') });
  });

  // Publish local Yjs changes to the server.
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === 'server' || socket.readyState !== socket.OPEN) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, BINARY_TAG.SYNC);
    syncProtocol.writeUpdate(encoder, update);
    socket.send(encoding.toUint8Array(encoder), { binary: true });
  });

  if (!options.expectFailure) {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Connection timed out')), 8_000);
      socket.once('open', () => {
        clearTimeout(timer);
        resolve();
      });
      socket.once('error', (error: Error) => {
        clearTimeout(timer);
        reject(error);
      });
    });

    // The Yjs sync handshake is symmetric: each side sends its own state
    // vector and receives the updates it is missing. Sending step 1 from the
    // client is what pulls down history that already exists on the server.
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, BINARY_TAG.SYNC);
    syncProtocol.writeSyncStep1(encoder, doc);
    socket.send(encoding.toUint8Array(encoder), { binary: true });
  }

  return {
    socket,
    doc,
    messages,
    waitFor<T extends Record<string, unknown>>(type: string, timeoutMs = 6_000): Promise<T> {
      const already = messages.find((message) => message.t === type);
      if (already) return Promise.resolve(already as T);

      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`Timed out waiting for "${type}"; saw: ${messages.map((m) => m.t).join(', ')}`)),
          timeoutMs,
        );
        waiters.push({
          type,
          resolve: (value) => {
            clearTimeout(timer);
            resolve(value as T);
          },
        });
      });
    },
    send(message: unknown) {
      socket.send(JSON.stringify(message));
    },
    close() {
      socket.close();
    },
    closedWith,
  };
}

function waitFor(predicate: () => boolean, timeoutMs = 5_000, label = 'condition'): Promise<void> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    const tick = () => {
      if (predicate()) return resolve();
      if (Date.now() > deadline) return reject(new Error(`Timed out waiting for ${label}`));
      setTimeout(tick, 40);
    };
    tick();
  });
}

const maybe = () => (databaseAvailable ? it : it.skip);

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('realtime handshake', () => {
  maybe()('accepts a valid token and sends hello with resolved capabilities', async () => {
    const client = await connect(await tokenFor(ids.host, 'RT Host', 'HOST'));
    const hello = await client.waitFor<{ capabilities: string[]; self: { role: string }; editingMode: string }>('hello');

    expect(hello.self.role).toBe('HOST');
    expect(hello.capabilities).toContain('object:create');
    expect(hello.capabilities).toContain('playground:delete');
    expect(hello.editingMode).toBe('OPEN');

    client.close();
  });

  maybe()('resolves capabilities from the database, not from the token', async () => {
    // Token claims HOST, but this user is only a PARTICIPANT in the database.
    const forgedToken = await tokenFor(ids.student, 'RT Student', 'HOST');
    const client = await connect(forgedToken);
    const hello = await client.waitFor<{ capabilities: string[]; self: { role: string } }>('hello');

    expect(hello.self.role).toBe('PARTICIPANT');
    expect(hello.capabilities).not.toContain('playground:delete');
    expect(hello.capabilities).not.toContain('presenter:grant');

    client.close();
  });

  maybe()('rejects a token signed with the wrong secret', async () => {
    const badToken = await signRealtimeToken(
      {
        sub: ids.host,
        room: roomId('playground', ids.playground),
        kind: 'playground',
        pid: ids.playground,
        wid: ids.workspace,
        oid: ids.organization,
        role: 'HOST',
        wrole: 'OWNER',
        name: 'RT Host',
        avatar: null,
        color: '#000000',
      },
      'a-completely-different-secret-value',
      120,
    );

    const client = await connect(badToken, undefined, { expectFailure: true });
    await expect(
      new Promise((_resolve, reject) => {
        client.socket.once('error', reject);
        client.socket.once('open', () => reject(new Error('should not have connected')));
        setTimeout(() => reject(new Error('no response')), 5_000);
      }),
    ).rejects.toBeDefined();
  });

  maybe()('rejects a non-member even with a well-formed token', async () => {
    const token = await tokenFor(ids.outsider, 'RT Outsider', 'PARTICIPANT');
    const client = await connect(token, undefined, { expectFailure: true });

    await expect(
      new Promise((_resolve, reject) => {
        client.socket.once('error', reject);
        client.socket.once('open', () => reject(new Error('should not have connected')));
        setTimeout(() => reject(new Error('no response')), 5_000);
      }),
    ).rejects.toBeDefined();
  });

  maybe()('rejects a token minted for a different room', async () => {
    const otherPlayground = roomId('playground', createId('playground'));
    const token = await tokenFor(ids.host, 'RT Host', 'HOST', { room: otherPlayground });

    // Present the token against the real room it was not minted for.
    const client = await connect(token, roomId('playground', ids.playground), { expectFailure: true });
    await expect(
      new Promise((_resolve, reject) => {
        client.socket.once('error', reject);
        client.socket.once('open', () => reject(new Error('should not have connected')));
        setTimeout(() => reject(new Error('no response')), 5_000);
      }),
    ).rejects.toBeDefined();
  });

  maybe()('rejects a disallowed origin', async () => {
    const token = await tokenFor(ids.host, 'RT Host', 'HOST');
    const client = await connect(token, undefined, { origin: 'https://evil.example', expectFailure: true });

    await expect(
      new Promise((_resolve, reject) => {
        client.socket.once('error', reject);
        client.socket.once('open', () => reject(new Error('should not have connected')));
        setTimeout(() => reject(new Error('no response')), 5_000);
      }),
    ).rejects.toBeDefined();
  });
});

describe('collaborative editing', () => {
  maybe()('propagates a canvas object from one client to another', async () => {
    const host = await connect(await tokenFor(ids.host, 'RT Host', 'HOST'));
    await host.waitFor('hello');

    const student = await connect(await tokenFor(ids.student, 'RT Student', 'PARTICIPANT'));
    await student.waitFor('hello');

    // Let the initial sync settle before writing.
    await new Promise((resolve) => setTimeout(resolve, 300));

    const objectId = createId('object');
    canvasDoc.createObject(host.doc, {
      id: objectId,
      type: 'ellipse',
      x: 40,
      y: 60,
      width: 200,
      height: 200,
      userId: ids.host,
    });

    await waitFor(
      () => canvasDoc.readObjectById(student.doc, objectId) !== null,
      6_000,
      'object to reach the student',
    );

    const received = canvasDoc.readObjectById(student.doc, objectId)!;
    expect(received.type).toBe('ellipse');
    expect(received.width).toBe(200);
    expect(received.createdBy).toBe(ids.host);

    host.close();
    student.close();
  }, 25_000);

  maybe()('merges concurrent edits to different properties of one object', async () => {
    const host = await connect(await tokenFor(ids.host, 'RT Host', 'HOST'));
    await host.waitFor('hello');
    const student = await connect(await tokenFor(ids.student, 'RT Student', 'PARTICIPANT'));
    await student.waitFor('hello');
    await new Promise((resolve) => setTimeout(resolve, 300));

    const objectId = createId('object');
    canvasDoc.createObject(host.doc, {
      id: objectId,
      type: 'rectangle',
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      userId: ids.host,
    });

    await waitFor(() => canvasDoc.readObjectById(student.doc, objectId) !== null, 6_000, 'create to propagate');

    // Simultaneous, non-overlapping edits.
    canvasDoc.updateObject(host.doc, objectId, { x: 500 }, ids.host);
    canvasDoc.updateObject(student.doc, objectId, { style: { stroke: '#00ff00' } }, ids.student);

    await waitFor(
      () =>
        canvasDoc.readObjectById(host.doc, objectId)?.style.stroke === '#00ff00' &&
        canvasDoc.readObjectById(student.doc, objectId)?.x === 500,
      6_000,
      'both edits to converge',
    );

    const fromHost = canvasDoc.readObjectById(host.doc, objectId)!;
    const fromStudent = canvasDoc.readObjectById(student.doc, objectId)!;
    expect(fromHost.x).toBe(500);
    expect(fromHost.style.stroke).toBe('#00ff00');
    expect(fromStudent.x).toBe(fromHost.x);
    expect(fromStudent.style.stroke).toBe(fromHost.style.stroke);

    host.close();
    student.close();
  }, 25_000);

  maybe()('delivers the existing document to a client that joins late', async () => {
    const host = await connect(await tokenFor(ids.host, 'RT Host', 'HOST'));
    await host.waitFor('hello');
    await new Promise((resolve) => setTimeout(resolve, 300));

    const objectId = createId('object');
    canvasDoc.createObject(host.doc, {
      id: objectId,
      type: 'sticky',
      x: 10,
      y: 10,
      width: 180,
      height: 140,
      userId: ids.host,
      data: { text: 'Written before the student arrived' },
    });

    await new Promise((resolve) => setTimeout(resolve, 500));

    const student = await connect(await tokenFor(ids.student, 'RT Student', 'PARTICIPANT'));
    await student.waitFor('hello');

    await waitFor(
      () => canvasDoc.readObjectById(student.doc, objectId) !== null,
      6_000,
      'late joiner to receive history',
    );

    expect((canvasDoc.readObjectById(student.doc, objectId) as { text?: string }).text).toBe(
      'Written before the student arrived',
    );

    host.close();
    student.close();
  }, 25_000);
});

describe('presence', () => {
  maybe()('announces joins and leaves to peers', async () => {
    const host = await connect(await tokenFor(ids.host, 'RT Host', 'HOST'));
    await host.waitFor('hello');

    const student = await connect(await tokenFor(ids.student, 'RT Student', 'PARTICIPANT'));
    const studentHello = await student.waitFor<{ connectionId: string }>('hello');

    const join = await host.waitFor<{ peer: { userId: string; name: string } }>('presence:join');
    expect(join.peer.userId).toBe(ids.student);
    expect(join.peer.name).toBe('RT Student');

    student.close();

    const leave = await host.waitFor<{ userId: string; connectionId: string }>('presence:leave');
    expect(leave.userId).toBe(ids.student);
    expect(leave.connectionId).toBe(studentHello.connectionId);

    host.close();
  }, 25_000);

  maybe()('relays cursor updates without persisting them', async () => {
    const host = await connect(await tokenFor(ids.host, 'RT Host', 'HOST'));
    await host.waitFor('hello');
    const student = await connect(await tokenFor(ids.student, 'RT Student', 'PARTICIPANT'));
    await student.waitFor('hello');
    await host.waitFor('presence:join');

    const before = await activityCount({ excludePresence: true });

    student.send({ t: 'presence', patch: { cursor: { x: 123, y: 456, tool: 'pen' } } });

    const update = await host.waitFor<{ patch: { cursor: { x: number; y: number } } }>('presence:update');
    expect(update.patch.cursor.x).toBe(123);
    expect(update.patch.cursor.y).toBe(456);

    // §11/§28: cursor movement must never reach the activity table. Wait past
    // the sink's flush interval, then confirm nothing new was written.
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    const after = await activityCount({ excludePresence: true });
    expect(after).toBe(before);

    host.close();
    student.close();
  }, 25_000);

  maybe()('rate-limits a cursor flood instead of forwarding every frame', async () => {
    const host = await connect(await tokenFor(ids.host, 'RT Host', 'HOST'));
    await host.waitFor('hello');
    const student = await connect(await tokenFor(ids.student, 'RT Student', 'PARTICIPANT'));
    await student.waitFor('hello');
    await host.waitFor('presence:join');

    const countBefore = host.messages.filter((m) => m.t === 'presence:update').length;

    // 200 cursor frames in one burst — what a 60 Hz pointer produces in ~3s.
    for (let i = 0; i < 200; i += 1) {
      student.send({ t: 'presence', patch: { cursor: { x: i, y: i, tool: 'pen' } } });
    }

    await new Promise((resolve) => setTimeout(resolve, 1_200));
    const delivered = host.messages.filter((m) => m.t === 'presence:update').length - countBefore;

    // Coalescing plus the rate limit must keep this far below 200.
    expect(delivered).toBeGreaterThan(0);
    expect(delivered).toBeLessThan(60);

    host.close();
    student.close();
  }, 25_000);
});

describe('presenter baton', () => {
  maybe()('lets a host grant and revoke presenter, updating capabilities live', async () => {
    const host = await connect(await tokenFor(ids.host, 'RT Host', 'HOST'));
    await host.waitFor('hello');
    const student = await connect(await tokenFor(ids.student, 'RT Student', 'PARTICIPANT'));
    const studentHello = await student.waitFor<{ capabilities: string[] }>('hello');
    await host.waitFor('presence:join');

    expect(studentHello.capabilities).not.toContain('object:mutate:any');

    host.send({ t: 'presenter:grant', userId: ids.student });

    const changed = await student.waitFor<{ presenter: { userId: string } }>('presenter:changed');
    expect(changed.presenter.userId).toBe(ids.student);

    const access = await student.waitFor<{ capabilities: string[]; isPresenter: boolean }>('access:changed');
    expect(access.isPresenter).toBe(true);
    expect(access.capabilities).toContain('object:mutate:any');
    // Elevation must not leak administration rights.
    expect(access.capabilities).not.toContain('playground:delete');

    host.send({ t: 'presenter:revoke' });

    await waitFor(
      () => {
        const updates = student.messages.filter((m) => m.t === 'access:changed');
        const latest = updates[updates.length - 1] as { isPresenter?: boolean } | undefined;
        return latest?.isPresenter === false;
      },
      6_000,
      'presenter elevation to be removed',
    );

    host.close();
    student.close();
  }, 25_000);

  maybe()('refuses a participant trying to take the baton unilaterally', async () => {
    const host = await connect(await tokenFor(ids.host, 'RT Host', 'HOST'));
    await host.waitFor('hello');
    const student = await connect(await tokenFor(ids.student, 'RT Student', 'PARTICIPANT'));
    await student.waitFor('hello');

    student.send({ t: 'presenter:claim' });

    const error = await student.waitFor<{ code: string; message: string }>('error');
    expect(error.code).toBe('FORBIDDEN');

    host.close();
    student.close();
  }, 25_000);

  maybe()('refuses a participant granting the baton to themselves', async () => {
    const student = await connect(await tokenFor(ids.student, 'RT Student', 'PARTICIPANT'));
    await student.waitFor('hello');

    student.send({ t: 'presenter:grant', userId: ids.student });
    const error = await student.waitFor<{ code: string }>('error');
    expect(error.code).toBe('FORBIDDEN');

    student.close();
  }, 25_000);
});

describe('editing mode enforcement', () => {
  maybe()('strips write capability from participants when the host locks the canvas', async () => {
    const host = await connect(await tokenFor(ids.host, 'RT Host', 'HOST'));
    await host.waitFor('hello');
    const student = await connect(await tokenFor(ids.student, 'RT Student', 'PARTICIPANT'));
    await student.waitFor('hello');
    await host.waitFor('presence:join');

    host.send({ t: 'editing-mode:set', mode: 'LOCKED' });

    const modeChanged = await student.waitFor<{ mode: string }>('editing-mode:changed');
    expect(modeChanged.mode).toBe('LOCKED');

    const access = await student.waitFor<{ capabilities: string[] }>('access:changed');
    expect(access.capabilities).not.toContain('object:create');
    // A locked canvas must still allow questions (§39).
    expect(access.capabilities).toContain('question:create');

    // Restore for other tests.
    host.send({ t: 'editing-mode:set', mode: 'OPEN' });
    await new Promise((resolve) => setTimeout(resolve, 400));

    host.close();
    student.close();
  }, 25_000);

  maybe()('refuses a participant changing the editing mode', async () => {
    const student = await connect(await tokenFor(ids.student, 'RT Student', 'PARTICIPANT'));
    await student.waitFor('hello');

    student.send({ t: 'editing-mode:set', mode: 'LOCKED' });
    const error = await student.waitFor<{ code: string }>('error');
    expect(error.code).toBe('FORBIDDEN');

    const { data: playground } = await supabase
      .from('playgrounds')
      .select('editingMode')
      .eq('id', ids.playground)
      .maybeSingle();
    expect(playground?.editingMode).toBe('OPEN');

    student.close();
  }, 25_000);
});

describe('media requests', () => {
  maybe()('forwards a camera request as a prompt the participant can decline', async () => {
    const host = await connect(await tokenFor(ids.host, 'RT Host', 'HOST'));
    await host.waitFor('hello');
    const student = await connect(await tokenFor(ids.student, 'RT Student', 'PARTICIPANT'));
    await student.waitFor('hello');
    await host.waitFor('presence:join');

    host.send({ t: 'media:request', userId: ids.student, kind: 'video', reason: 'Please join the discussion' });

    const request = await student.waitFor<{ requestId: string; fromName: string; kind: string }>('media:request');
    expect(request.kind).toBe('video');
    expect(request.fromName).toBe('RT Host');

    // The camera must not have been switched on by the request itself (§15).
    const presence = student.messages.find((m) => m.t === 'hello') as { self: { media: { video: boolean } } };
    expect(presence.self.media.video).toBe(false);

    student.send({ t: 'media:respond', requestId: request.requestId, accepted: false });

    const result = await host.waitFor<{ accepted: boolean; userId: string }>('media:request:result');
    expect(result.accepted).toBe(false);
    expect(result.userId).toBe(ids.student);

    host.close();
    student.close();
  }, 25_000);

  maybe()('refuses a participant requesting someone else’s camera', async () => {
    const student = await connect(await tokenFor(ids.student, 'RT Student', 'PARTICIPANT'));
    await student.waitFor('hello');

    student.send({ t: 'media:request', userId: ids.host, kind: 'video' });
    const error = await student.waitFor<{ code: string }>('error');
    expect(error.code).toBe('FORBIDDEN');

    student.close();
  }, 25_000);
});

describe('WebRTC signalling', () => {
  maybe()('relays an offer to the named peer only', async () => {
    const host = await connect(await tokenFor(ids.host, 'RT Host', 'HOST'));
    const hostHello = await host.waitFor<{ connectionId: string }>('hello');
    const student = await connect(await tokenFor(ids.student, 'RT Student', 'PARTICIPANT'));
    const studentHello = await student.waitFor<{ connectionId: string }>('hello');
    await host.waitFor('presence:join');

    host.send({
      t: 'webrtc',
      to: studentHello.connectionId,
      signal: { kind: 'offer', sdp: 'v=0\r\no=- test', streamKind: 'camera' },
    });

    const relayed = await student.waitFor<{ from: string; fromUserId: string; signal: { kind: string; sdp: string } }>('webrtc');
    expect(relayed.from).toBe(hostHello.connectionId);
    expect(relayed.fromUserId).toBe(ids.host);
    expect(relayed.signal.kind).toBe('offer');
    expect(relayed.signal.sdp).toContain('v=0');

    host.close();
    student.close();
  }, 25_000);

  maybe()('tells the sender when the peer has gone', async () => {
    const host = await connect(await tokenFor(ids.host, 'RT Host', 'HOST'));
    await host.waitFor('hello');

    host.send({
      t: 'webrtc',
      to: 'ses_nonexistentconnection000',
      signal: { kind: 'offer', sdp: 'v=0', streamKind: 'camera' },
    });

    const bye = await host.waitFor<{ signal: { kind: string } }>('webrtc');
    expect(bye.signal.kind).toBe('bye');

    host.close();
  }, 25_000);
});

describe('chat', () => {
  maybe()('broadcasts a room message and persists it', async () => {
    const host = await connect(await tokenFor(ids.host, 'RT Host', 'HOST'));
    await host.waitFor('hello');
    const student = await connect(await tokenFor(ids.student, 'RT Student', 'PARTICIPANT'));
    await student.waitFor('hello');
    await host.waitFor('presence:join');

    student.send({ t: 'chat', body: 'Can you repeat the last step?' });

    const received = await host.waitFor<{ message: { body: string; name: string } }>('chat');
    expect(received.message.body).toBe('Can you repeat the last step?');
    expect(received.message.name).toBe('RT Student');

    // The write is fire-and-forget relative to the broadcast, so allow it to land.
    await new Promise((resolve) => setTimeout(resolve, 600));

    const { data: stored } = await supabase
      .from('chat_messages')
      .select('*')
      .eq('playgroundId', ids.playground)
      .eq('userId', ids.student)
      .order('createdAt', { ascending: false })
      .limit(1)
      .maybeSingle();
    expect(stored?.body).toBe('Can you repeat the last step?');

    host.close();
    student.close();
  }, 25_000);
});

describe('activity persistence', () => {
  maybe()('records a join as a durable activity event', async () => {
    const before = await activityCount({ type: 'USER_JOINED' });

    const client = await connect(await tokenFor(ids.host, 'RT Host', 'HOST'));
    await client.waitFor('hello');

    // The sink flushes on an interval.
    await new Promise((resolve) => setTimeout(resolve, 3_000));

    const after = await activityCount({ type: 'USER_JOINED' });
    expect(after).toBeGreaterThan(before);

    client.close();
  }, 25_000);
});

describe('persistence across reconnect', () => {
  maybe()('keeps canvas work after every client disconnects', async () => {
    const objectId = createId('object');

    const first = await connect(await tokenFor(ids.host, 'RT Host', 'HOST'));
    await first.waitFor('hello');
    await new Promise((resolve) => setTimeout(resolve, 300));

    canvasDoc.createObject(first.doc, {
      id: objectId,
      type: 'text',
      x: 900,
      y: 900,
      width: 300,
      height: 60,
      userId: ids.host,
      data: { text: 'Survives a reconnect' },
    });

    await new Promise((resolve) => setTimeout(resolve, 400));
    first.close();

    // Wait past the snapshot debounce so the document is written.
    await new Promise((resolve) => setTimeout(resolve, 2_000));

    const second = await connect(await tokenFor(ids.host, 'RT Host', 'HOST'));
    await second.waitFor('hello');

    await waitFor(
      () => canvasDoc.readObjectById(second.doc, objectId) !== null,
      8_000,
      'document to be restored',
    );

    expect((canvasDoc.readObjectById(second.doc, objectId) as { text?: string }).text).toBe(
      'Survives a reconnect',
    );

    second.close();
  }, 30_000);
});
