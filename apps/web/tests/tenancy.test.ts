import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadRootEnv } from '@playground/shared/env';

loadRootEnv();

/**
 * Tenancy integration tests.
 *
 * These exercise the authorization spine of the product through the real
 * database: who can create what, who can invite whom, why a member cannot
 * promote themselves, and why another organization's data is invisible.
 *
 * The server actions call `requireUserId()`, which reads the Auth.js session —
 * that is mocked so each test runs as a specific user. Everything below that
 * boundary (access resolution, capability checks, escalation guards, activity
 * events) is the real implementation.
 *
 * Backed by supabase-js. The small `fetchOne`/`fetchMaybe`/`fetchMany` helpers
 * stand in for the Prisma `findUnique(OrThrow)`/`findMany` the tests used to
 * call, translating composite-key lookups into `.eq()` chains.
 */

let currentUserIdOverride: string | null = null;

/**
 * A complete mock rather than `importOriginal`: the real `@/lib/auth` imports
 * next-auth, which cannot initialise outside the Next runtime. The tenancy
 * module only uses `requireUserId` from it, so the mock is minimal by design.
 */
vi.mock('@/lib/auth', () => ({
  requireUserId: async () => {
    if (!currentUserIdOverride) throw new Error('UNAUTHENTICATED');
    return currentUserIdOverride;
  },
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: () => undefined,
    set: () => undefined,
    delete: () => undefined,
    has: () => false,
  }),
}));

const { supabase } = await import('@playground/db');
const { createId, presenceColorFor, canAssignPlaygroundRole } = await import('@playground/shared');
const {
  createWorkspaceAction,
  createPlaygroundAction,
  createInviteLinkAction,
  acceptInvitationAction,
  updatePlaygroundMemberAction,
  removePlaygroundMemberAction,
  mintRealtimeToken,
  getInvitationPreview,
} = await import('../src/lib/actions/tenancy');

// --- supabase-js read helpers (the Prisma query API the tests used to lean on) ---

async function fetchOne<T = Record<string, unknown>>(
  table: string,
  match: Record<string, string>,
  columns = '*',
): Promise<T> {
  let query = supabase.from(table).select(columns);
  for (const [column, value] of Object.entries(match)) query = query.eq(column, value);
  const { data, error } = await query.single();
  if (error) throw error;
  return data as T;
}

async function fetchMaybe<T = Record<string, unknown>>(
  table: string,
  match: Record<string, string>,
  columns = '*',
): Promise<T | null> {
  let query = supabase.from(table).select(columns);
  for (const [column, value] of Object.entries(match)) query = query.eq(column, value);
  const { data } = await query.maybeSingle();
  return (data as T) ?? null;
}

async function fetchMany<T = Record<string, unknown>>(
  table: string,
  match: Record<string, string>,
  columns = '*',
): Promise<T[]> {
  let query = supabase.from(table).select(columns);
  for (const [column, value] of Object.entries(match)) query = query.eq(column, value);
  const { data } = await query;
  return (data as T[]) ?? [];
}

const databaseAvailable = await (async () => {
  try {
    const { error } = await supabase.from('users').select('id', { head: true, count: 'exact' });
    if (error) throw error;
    return true;
  } catch {
    // eslint-disable-next-line no-console
    console.warn('\n  Skipping tenancy tests: no database reachable.\n');
    return false;
  }
})();

const maybe = () => (databaseAvailable ? it : it.skip);

const suffix = Date.now();
const users = {
  owner: { id: createId('user'), email: `ten-owner-${suffix}@test.local`, name: 'Owner' },
  member: { id: createId('user'), email: `ten-member-${suffix}@test.local`, name: 'Member' },
  outsider: { id: createId('user'), email: `ten-outsider-${suffix}@test.local`, name: 'Outsider' },
};

const created = {
  organizationIds: [] as string[],
  workspaceIds: [] as string[],
  playgroundIds: [] as string[],
};

/**
 * Runs `fn` acting as `userId`.
 *
 * Overrides nest correctly by restoring the *previous* actor rather than
 * clearing to null — several tests act as the owner while a nested step acts as
 * a student.
 */
async function as<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const previous = currentUserIdOverride;
  currentUserIdOverride = userId;
  try {
    return await fn();
  } finally {
    currentUserIdOverride = previous;
  }
}

function toForm(fields: Record<string, string | undefined>): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) form.set(key, value);
  }
  return form;
}

async function makeWorkspace(ownerId: string, name: string): Promise<string> {
  return as(ownerId, async () => {
    const result = await createWorkspaceAction(null, toForm({ name }));
    if (!result.ok) throw new Error(result.error);
    const { workspaceId, organizationId } = result.data as never as {
      workspaceId: string;
      organizationId: string;
    };
    created.workspaceIds.push(workspaceId);
    created.organizationIds.push(organizationId);
    return workspaceId;
  });
}

async function makePlayground(ownerId: string, workspaceId: string, name: string): Promise<string> {
  return as(ownerId, async () => {
    const result = await createPlaygroundAction(null, toForm({ workspaceId, name }));
    if (!result.ok) throw new Error(result.error);
    created.playgroundIds.push(result.data.playgroundId);
    return result.data.playgroundId;
  });
}

async function joinViaLink(
  userId: string,
  playgroundId: string,
  role: 'CO_HOST' | 'EDITOR' | 'PARTICIPANT' | 'VIEWER',
): Promise<void> {
  const token = await as(users.owner.id, async () => {
    const link = await createInviteLinkAction(playgroundId, {
      role,
      expiresInHours: 24,
      maxUses: null,
    });
    if (!link.ok) throw new Error(link.error);
    return link.data.token;
  });

  await as(userId, () => acceptInvitationAction(token));
}

beforeAll(async () => {
  if (!databaseAvailable) return;

  for (const user of Object.values(users)) {
    const { error } = await supabase.from('users').insert({
      id: user.id,
      email: user.email,
      name: user.name,
      emailVerified: new Date().toISOString(),
      color: presenceColorFor(user.id),
    });
    if (error) throw error;
  }
}, 60_000);

afterAll(async () => {
  if (!databaseAvailable) return;

  await supabase.from('organizations').delete().in('id', created.organizationIds);
  await supabase
    .from('users')
    .delete()
    .in('id', Object.values(users).map((user) => user.id));
  currentUserIdOverride = null;
}, 30_000);

// ---------------------------------------------------------------------------

describe('workspace creation', () => {
  maybe()('creates a workspace and makes the creator owner at both levels', async () => {
    const workspaceId = await makeWorkspace(users.owner.id, `Tenancy Test ${suffix}`);

    const membership = await fetchOne<{ role: string }>(
      'workspace_members',
      { workspaceId, userId: users.owner.id },
      'role',
    );
    expect(membership.role).toBe('OWNER');

    const workspace = await fetchOne<{ organizationId: string }>(
      'workspaces',
      { id: workspaceId },
      'organizationId',
    );
    const orgMembership = await fetchOne<{ role: string }>(
      'organization_members',
      { organizationId: workspace.organizationId, userId: users.owner.id },
      'role',
    );
    expect(orgMembership.role).toBe('OWNER');
  });

  maybe()('rejects a workspace inside an organization the caller does not belong to', async () => {
    const ownerWorkspace = await makeWorkspace(users.owner.id, `Owner Org ${suffix}`);
    const { organizationId } = await fetchOne<{ organizationId: string }>(
      'workspaces',
      { id: ownerWorkspace },
      'organizationId',
    );

    const result = await as(users.outsider.id, () =>
      createWorkspaceAction(null, toForm({ name: 'Hostile workspace', organizationId })),
    );

    expect(result.ok).toBe(false);
  });

  maybe()('rejects an unauthenticated caller', async () => {
    const result = await createWorkspaceAction(null, toForm({ name: 'Ghost workspace' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('UNAUTHENTICATED');
  });
});

describe('playground creation', () => {
  maybe()('lets a workspace member create a playground and become its host', async () => {
    const workspaceId = await makeWorkspace(users.owner.id, `PG Host WS ${suffix}`);

    const { error } = await supabase.from('workspace_members').insert({
      id: createId('membership'),
      workspaceId,
      userId: users.member.id,
      role: 'MEMBER',
    });
    if (error) throw error;

    const result = await as(users.member.id, () =>
      createPlaygroundAction(null, toForm({ workspaceId, name: 'Member Room', aiSupervision: '1' })),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const playgroundId = result.data.playgroundId;
    created.playgroundIds.push(playgroundId);

    const membership = await fetchOne<{ role: string }>(
      'playground_members',
      { playgroundId, userId: users.member.id },
      'role',
    );
    expect(membership.role).toBe('HOST');

    const playground = await fetchOne<{ aiSupervisionEnabled: boolean }>('playgrounds', {
      id: playgroundId,
    });
    expect(playground.aiSupervisionEnabled).toBe(true);
  });

  maybe()('refuses someone who is not in the workspace', async () => {
    const workspaceId = await makeWorkspace(users.owner.id, `PG Out WS ${suffix}`);

    const result = await as(users.outsider.id, () =>
      createPlaygroundAction(null, toForm({ workspaceId, name: 'Hostile room' })),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_FOUND');
  });
});

describe('invite links', () => {
  maybe()('issues, previews and redeems a link at the link’s role', async () => {
    const workspaceId = await makeWorkspace(users.owner.id, `Invite WS ${suffix}`);
    const playgroundId = await makePlayground(users.owner.id, workspaceId, 'Invite Room');

    const link = await as(users.owner.id, () =>
      createInviteLinkAction(playgroundId, { role: 'EDITOR', expiresInHours: 24, maxUses: null }),
    );
    expect(link.ok).toBe(true);
    if (!link.ok) return;

    expect(link.data.url).toBe(`/invite/${link.data.token}`);

    const preview = await getInvitationPreview(link.data.token);
    expect(preview.ok).toBe(true);
    if (preview.ok) {
      expect(preview.data.valid).toBe(true);
      expect(preview.data.role).toBe('EDITOR');
      expect(preview.data.inviterName).toBe('Owner');
      expect(preview.data.playgroundName).toBe('Invite Room');
    }

    await as(users.outsider.id, () => acceptInvitationAction(link.data.token));

    const membership = await fetchOne<{ role: string }>(
      'playground_members',
      { playgroundId, userId: users.outsider.id },
      'role',
    );
    expect(membership.role).toBe('EDITOR');

    // The workspace seat comes with the invite.
    const wsMembership = await fetchMaybe('workspace_members', {
      workspaceId,
      userId: users.outsider.id,
    });
    expect(wsMembership).not.toBeNull();
  });

  maybe()('rejects a forged token', async () => {
    const result = await as(users.outsider.id, () =>
      acceptInvitationAction(`deadbeef${'0'.repeat(40)}`),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('GONE');
  });

  maybe()('is idempotent when the same person accepts twice', async () => {
    const workspaceId = await makeWorkspace(users.owner.id, `Idem WS ${suffix}`);
    const playgroundId = await makePlayground(users.owner.id, workspaceId, 'Idempotent Room');

    const token = await as(users.owner.id, async () => {
      const link = await createInviteLinkAction(playgroundId, {
        role: 'PARTICIPANT',
        expiresInHours: 1,
        maxUses: null,
      });
      if (!link.ok) throw new Error(link.error);
      return link.data.token;
    });

    await as(users.outsider.id, () => acceptInvitationAction(token));
    const second = await as(users.outsider.id, () => acceptInvitationAction(token));

    // A revisit of the invite page must not error or duplicate the row.
    expect(second.ok).toBe(true);
    const memberships = await fetchMany('playground_members', {
      playgroundId,
      userId: users.outsider.id,
    });
    expect(memberships).toHaveLength(1);
  });
});

describe('role assignment guards', () => {
  maybe()('a participant cannot promote themselves to co-host', async () => {
    const workspaceId = await makeWorkspace(users.owner.id, `Guard WS ${suffix}`);
    const playgroundId = await makePlayground(users.owner.id, workspaceId, 'Guard Room');

    await joinViaLink(users.member.id, playgroundId, 'PARTICIPANT');

    const result = await as(users.member.id, () =>
      updatePlaygroundMemberAction(playgroundId, users.member.id, { role: 'CO_HOST' }),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('FORBIDDEN');

    const unchanged = await fetchOne<{ role: string }>(
      'playground_members',
      { playgroundId, userId: users.member.id },
      'role',
    );
    expect(unchanged.role).toBe('PARTICIPANT');
  });

  maybe()('the host can promote a participant, and the matrix agrees', () => {
    expect(canAssignPlaygroundRole('HOST', 'CO_HOST')).toBe(true);
    expect(canAssignPlaygroundRole('PARTICIPANT', 'CO_HOST')).toBe(false);
  });

  maybe()('a co-host cannot remove the host', async () => {
    const workspaceId = await makeWorkspace(users.owner.id, `Rank WS ${suffix}`);
    const playgroundId = await makePlayground(users.owner.id, workspaceId, 'Rank Room');

    await joinViaLink(users.member.id, playgroundId, 'CO_HOST');

    const result = await as(users.member.id, () =>
      removePlaygroundMemberAction(playgroundId, users.owner.id),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('FORBIDDEN');

    expect(
      await fetchMaybe('playground_members', { playgroundId, userId: users.owner.id }),
    ).not.toBeNull();
  });

  maybe()('the host can demote and remove a participant', async () => {
    const workspaceId = await makeWorkspace(users.owner.id, `Demote WS ${suffix}`);
    const playgroundId = await makePlayground(users.owner.id, workspaceId, 'Demote Room');

    await joinViaLink(users.member.id, playgroundId, 'EDITOR');

    const promote = await as(users.owner.id, () =>
      updatePlaygroundMemberAction(playgroundId, users.member.id, { role: 'PARTICIPANT' }),
    );
    expect(promote.ok).toBe(true);

    const role = await fetchOne<{ role: string }>(
      'playground_members',
      { playgroundId, userId: users.member.id },
      'role',
    );
    expect(role.role).toBe('PARTICIPANT');

    const remove = await as(users.owner.id, () =>
      removePlaygroundMemberAction(playgroundId, users.member.id),
    );
    expect(remove.ok).toBe(true);

    expect(
      await fetchMaybe('playground_members', { playgroundId, userId: users.member.id }),
    ).toBeNull();
  });
});

describe('tenant isolation', () => {
  maybe()('a realtime token is refused for a playground with no relationship', async () => {
    const workspaceId = await makeWorkspace(users.owner.id, `Isolation WS ${suffix}`);
    const playgroundId = await makePlayground(users.owner.id, workspaceId, 'Isolated Room');

    const result = await as(users.outsider.id, () => mintRealtimeToken('playground', playgroundId));

    // NOT_FOUND, not FORBIDDEN: existence must not be confirmable (§49).
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_FOUND');
  });

  maybe()('a member token succeeds and binds to the right room', async () => {
    const workspaceId = await makeWorkspace(users.owner.id, `Token WS ${suffix}`);
    const playgroundId = await makePlayground(users.owner.id, workspaceId, 'Token Room');

    const result = await as(users.owner.id, () => mintRealtimeToken('playground', playgroundId));

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.token.split('.')).toHaveLength(3);
    expect(result.data.room).toBe(`playground:${playgroundId}`);
    expect(result.data.playgroundId).toBe(playgroundId);
  });

  maybe()('activity events carry the acting organization, not a client-supplied one', async () => {
    const workspaceId = await makeWorkspace(users.owner.id, `Audit WS ${suffix}`);
    const playgroundId = await makePlayground(users.owner.id, workspaceId, 'Audited Room');

    const playground = await fetchOne<{ organizationId: string }>(
      'playgrounds',
      { id: playgroundId },
      'organizationId',
    );

    const { data: event, error } = await supabase
      .from('activity_events')
      .select('organizationId, workspaceId, actorId')
      .eq('playgroundId', playgroundId)
      .eq('type', 'PLAYGROUND_CREATED')
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!event) throw new Error('expected a PLAYGROUND_CREATED activity event');

    expect(event.organizationId).toBe(playground.organizationId);
    expect(event.workspaceId).toBe(workspaceId);
    expect(event.actorId).toBe(users.owner.id);
  });
});
