import { describe, expect, it } from 'vitest';
import {
  PLAYGROUND_ROLES,
  PLAYGROUND_ROLE_CAPABILITIES,
  WORKSPACE_ROLES,
  WORKSPACE_ROLE_CAPABILITIES,
  canActOnMember,
  canAssignPlaygroundRole,
  canAssignWorkspaceRole,
  canMutateResource,
  can,
  assertCan,
  assertSameOrganization,
  playgroundRank,
  resolvePlaygroundAccess,
  resolveWorkspaceAccess,
  workspaceRank,
  type PlaygroundAccessInput,
} from '../src/permissions/index.js';
import { AppError } from '../src/errors.js';

const baseInput: PlaygroundAccessInput = {
  userId: 'usr_aaaaaaaaaaaaaaaaaaaaaaaa',
  playgroundId: 'pgd_bbbbbbbbbbbbbbbbbbbbbbbb',
  workspaceId: 'wsp_cccccccccccccccccccccccc',
  organizationId: 'org_dddddddddddddddddddddddd',
  membershipRole: 'PARTICIPANT',
  workspaceRole: 'MEMBER',
};

describe('role ranking', () => {
  it('orders workspace roles', () => {
    expect(workspaceRank('OWNER')).toBeGreaterThan(workspaceRank('ADMIN'));
    expect(workspaceRank('ADMIN')).toBeGreaterThan(workspaceRank('MEMBER'));
    expect(workspaceRank('MEMBER')).toBeGreaterThan(workspaceRank('GUEST'));
    expect(workspaceRank(null)).toBe(-1);
  });

  it('orders playground roles', () => {
    expect(playgroundRank('HOST')).toBeGreaterThan(playgroundRank('CO_HOST'));
    expect(playgroundRank('CO_HOST')).toBeGreaterThan(playgroundRank('EDITOR'));
    expect(playgroundRank('EDITOR')).toBeGreaterThan(playgroundRank('PARTICIPANT'));
    expect(playgroundRank('PARTICIPANT')).toBeGreaterThan(playgroundRank('VIEWER'));
  });
});

describe('capability matrix monotonicity', () => {
  it('never removes a capability as playground rank increases', () => {
    const ordered = [...PLAYGROUND_ROLES].sort((a, b) => playgroundRank(a) - playgroundRank(b));
    for (let i = 1; i < ordered.length; i += 1) {
      const lower = PLAYGROUND_ROLE_CAPABILITIES[ordered[i - 1]!];
      const higher = PLAYGROUND_ROLE_CAPABILITIES[ordered[i]!];
      for (const capability of lower) {
        expect(
          higher.has(capability),
          `${ordered[i]} is missing "${capability}" held by ${ordered[i - 1]}`,
        ).toBe(true);
      }
    }
  });

  it('never removes a capability as workspace rank increases', () => {
    const ordered = [...WORKSPACE_ROLES].sort((a, b) => workspaceRank(a) - workspaceRank(b));
    for (let i = 1; i < ordered.length; i += 1) {
      const lower = WORKSPACE_ROLE_CAPABILITIES[ordered[i - 1]!];
      const higher = WORKSPACE_ROLE_CAPABILITIES[ordered[i]!];
      for (const capability of lower) {
        expect(higher.has(capability)).toBe(true);
      }
    }
  });
});

describe('privilege escalation guards', () => {
  it('forbids assigning a role at or above your own', () => {
    expect(canAssignPlaygroundRole('CO_HOST', 'CO_HOST')).toBe(false);
    expect(canAssignPlaygroundRole('CO_HOST', 'HOST')).toBe(false);
    expect(canAssignPlaygroundRole('CO_HOST', 'EDITOR')).toBe(true);
    expect(canAssignPlaygroundRole('PARTICIPANT', 'VIEWER')).toBe(true);
    expect(canAssignPlaygroundRole('VIEWER', 'VIEWER')).toBe(false);
  });

  it('never lets a host grant HOST directly (transfer is a separate flow)', () => {
    expect(canAssignPlaygroundRole('HOST', 'HOST')).toBe(false);
    expect(canAssignPlaygroundRole('HOST', 'CO_HOST')).toBe(true);
  });

  it('applies the same rule to workspace roles', () => {
    expect(canAssignWorkspaceRole('OWNER', 'OWNER')).toBe(false);
    expect(canAssignWorkspaceRole('OWNER', 'ADMIN')).toBe(true);
    expect(canAssignWorkspaceRole('ADMIN', 'ADMIN')).toBe(false);
    expect(canAssignWorkspaceRole('MEMBER', 'GUEST')).toBe(true);
    expect(canAssignWorkspaceRole('GUEST', 'GUEST')).toBe(false);
  });
});

describe('resolvePlaygroundAccess', () => {
  it('gives a participant create/edit but not moderation', () => {
    const access = resolvePlaygroundAccess(baseInput);
    expect(can(access, 'object:create')).toBe(true);
    expect(can(access, 'object:mutate:any')).toBe(false);
    expect(can(access, 'presenter:grant')).toBe(false);
    expect(access.isMember).toBe(true);
  });

  it('gives a viewer no canvas write access', () => {
    const access = resolvePlaygroundAccess({ ...baseInput, membershipRole: 'VIEWER' });
    expect(can(access, 'object:create')).toBe(false);
    expect(can(access, 'object:read')).toBe(true);
    // A viewer must still be able to ask a question, even in a locked room.
    expect(can(access, 'question:create')).toBe(true);
  });

  it('returns no capabilities for a non-member', () => {
    const access = resolvePlaygroundAccess({
      ...baseInput,
      membershipRole: null,
      workspaceRole: 'MEMBER',
    });
    expect(access.capabilities.size).toBe(0);
    expect(access.isMember).toBe(false);
    expect(can(access, 'playground:read')).toBe(false);
  });

  it('strips every capability from a suspended member', () => {
    const access = resolvePlaygroundAccess({ ...baseInput, membershipRole: 'CO_HOST', suspended: true });
    expect(access.capabilities.size).toBe(0);
    expect(access.role).toBeNull();
  });

  it('escalates a workspace owner to HOST on a playground they are not a member of', () => {
    const access = resolvePlaygroundAccess({
      ...baseInput,
      membershipRole: null,
      workspaceRole: 'OWNER',
    });
    expect(access.role).toBe('HOST');
    expect(access.viaWorkspaceEscalation).toBe(true);
    expect(can(access, 'playground:delete')).toBe(true);
  });

  it('respects the adminsCanManagePlaygrounds workspace setting', () => {
    const denied = resolvePlaygroundAccess({
      ...baseInput,
      membershipRole: null,
      workspaceRole: 'ADMIN',
      adminsCanManagePlaygrounds: false,
    });
    expect(denied.role).toBeNull();
    expect(denied.capabilities.size).toBe(0);

    const allowed = resolvePlaygroundAccess({
      ...baseInput,
      membershipRole: null,
      workspaceRole: 'ADMIN',
      adminsCanManagePlaygrounds: true,
    });
    expect(allowed.role).toBe('CO_HOST');
    expect(can(allowed, 'playground:delete')).toBe(false);
  });

  it('does not escalate a plain workspace member', () => {
    const access = resolvePlaygroundAccess({
      ...baseInput,
      membershipRole: null,
      workspaceRole: 'MEMBER',
    });
    expect(access.role).toBeNull();
  });
});

describe('presenter elevation', () => {
  it('adds moderation-grade edit rights while the baton is held', () => {
    const access = resolvePlaygroundAccess({ ...baseInput, membershipRole: 'VIEWER', isPresenter: true });
    expect(can(access, 'object:create')).toBe(true);
    expect(can(access, 'object:mutate:any')).toBe(true);
    expect(can(access, 'presentation:present')).toBe(true);
    // Elevation must not leak administration rights.
    expect(can(access, 'playground:delete')).toBe(false);
    expect(can(access, 'playground:member:remove')).toBe(false);
  });

  it('removes the elevation as soon as the baton is released', () => {
    const withBaton = resolvePlaygroundAccess({ ...baseInput, membershipRole: 'VIEWER', isPresenter: true });
    const without = resolvePlaygroundAccess({ ...baseInput, membershipRole: 'VIEWER', isPresenter: false });
    expect(can(withBaton, 'object:create')).toBe(true);
    expect(can(without, 'object:create')).toBe(false);
  });

  it('does not let a participant self-claim the baton without a grant', () => {
    const access = resolvePlaygroundAccess({ ...baseInput, membershipRole: 'PARTICIPANT' });
    expect(can(access, 'presenter:claim')).toBe(false);
  });
});

describe('editing modes', () => {
  it('RESTRICTED blocks participants but allows hosts, co-hosts and the presenter', () => {
    const participant = resolvePlaygroundAccess({ ...baseInput, editingMode: 'RESTRICTED' });
    expect(can(participant, 'object:create')).toBe(false);
    expect(can(participant, 'question:create')).toBe(true);

    const coHost = resolvePlaygroundAccess({
      ...baseInput,
      membershipRole: 'CO_HOST',
      editingMode: 'RESTRICTED',
    });
    expect(can(coHost, 'object:create')).toBe(true);

    const presenter = resolvePlaygroundAccess({
      ...baseInput,
      membershipRole: 'PARTICIPANT',
      isPresenter: true,
      editingMode: 'RESTRICTED',
    });
    expect(can(presenter, 'object:create')).toBe(true);
  });

  it('LOCKED blocks everyone except the host', () => {
    const coHost = resolvePlaygroundAccess({
      ...baseInput,
      membershipRole: 'CO_HOST',
      editingMode: 'LOCKED',
    });
    expect(can(coHost, 'object:create')).toBe(false);

    const presenter = resolvePlaygroundAccess({
      ...baseInput,
      membershipRole: 'EDITOR',
      isPresenter: true,
      editingMode: 'LOCKED',
    });
    expect(can(presenter, 'object:create')).toBe(false);

    const host = resolvePlaygroundAccess({ ...baseInput, membershipRole: 'HOST', editingMode: 'LOCKED' });
    expect(can(host, 'object:create')).toBe(true);
  });

  it('archived playgrounds are read-only even for the host', () => {
    const host = resolvePlaygroundAccess({ ...baseInput, membershipRole: 'HOST', archived: true });
    expect(can(host, 'object:create')).toBe(false);
    expect(can(host, 'object:read')).toBe(true);
    expect(can(host, 'playground:delete')).toBe(false);
  });
});

describe('canMutateResource', () => {
  const participant = resolvePlaygroundAccess(baseInput);
  const editor = resolvePlaygroundAccess({ ...baseInput, membershipRole: 'EDITOR' });

  it('lets a participant edit only their own objects', () => {
    expect(canMutateResource(participant, { createdById: baseInput.userId })).toBe(true);
    expect(canMutateResource(participant, { createdById: 'usr_someoneelse00000000000' })).toBe(false);
  });

  it('lets an editor edit anyone’s objects', () => {
    expect(canMutateResource(editor, { createdById: 'usr_someoneelse00000000000' })).toBe(true);
  });

  it('honours frame assignment for participants', () => {
    expect(
      canMutateResource(participant, {
        createdById: 'usr_teacher0000000000000000',
        assignedToId: baseInput.userId,
      }),
    ).toBe(true);
  });

  it('respects locks unless the actor may unlock', () => {
    expect(canMutateResource(participant, { createdById: baseInput.userId, locked: true })).toBe(false);
    expect(canMutateResource(editor, { createdById: baseInput.userId, locked: true })).toBe(true);
  });
});

describe('canActOnMember', () => {
  it('lets a host remove a co-host but not another host', () => {
    const host = resolvePlaygroundAccess({ ...baseInput, membershipRole: 'HOST' });
    expect(canActOnMember(host, { userId: 'usr_x00000000000000000000000', role: 'CO_HOST' })).toBe(true);
    expect(canActOnMember(host, { userId: 'usr_y00000000000000000000000', role: 'HOST' })).toBe(false);
  });

  it('always allows self-actions (leaving, self-mute)', () => {
    const viewer = resolvePlaygroundAccess({ ...baseInput, membershipRole: 'VIEWER' });
    expect(canActOnMember(viewer, { userId: baseInput.userId, role: 'VIEWER' })).toBe(true);
  });

  it('forbids acting on an equal rank', () => {
    const coHost = resolvePlaygroundAccess({ ...baseInput, membershipRole: 'CO_HOST' });
    expect(canActOnMember(coHost, { userId: 'usr_z00000000000000000000000', role: 'CO_HOST' })).toBe(false);
  });
});

describe('tenant isolation', () => {
  it('reports a cross-tenant read as NOT_FOUND, never FORBIDDEN', () => {
    const access = resolvePlaygroundAccess(baseInput);
    let thrown: unknown;
    try {
      assertSameOrganization(access, { organizationId: 'org_otherrrrrrrrrrrrrrrrrrr' });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AppError);
    expect((thrown as AppError).code).toBe('NOT_FOUND');
  });

  it('passes for the same organization', () => {
    const access = resolvePlaygroundAccess(baseInput);
    expect(() => assertSameOrganization(access, { organizationId: access.organizationId })).not.toThrow();
  });
});

describe('assertCan', () => {
  it('throws a 403 carrying the required capability', () => {
    const viewer = resolvePlaygroundAccess({ ...baseInput, membershipRole: 'VIEWER' });
    try {
      assertCan(viewer, 'object:create');
      throw new Error('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      const appError = error as AppError;
      expect(appError.status).toBe(403);
      expect(appError.meta?.required).toBe('object:create');
      // The serialised body must not leak internals.
      expect(JSON.stringify(appError.toJSON())).not.toContain('internal');
    }
  });
});

describe('resolveWorkspaceAccess', () => {
  it('grants playground creation to members', () => {
    const access = resolveWorkspaceAccess({
      userId: baseInput.userId,
      workspaceId: baseInput.workspaceId,
      organizationId: baseInput.organizationId,
      role: 'MEMBER',
    });
    expect(can(access, 'workspace:playground:create')).toBe(true);
    expect(can(access, 'workspace:delete')).toBe(false);
  });

  it('denies everything to a suspended member', () => {
    const access = resolveWorkspaceAccess({
      userId: baseInput.userId,
      workspaceId: baseInput.workspaceId,
      organizationId: baseInput.organizationId,
      role: 'ADMIN',
      suspended: true,
    });
    expect(access.capabilities.size).toBe(0);
    expect(access.isMember).toBe(false);
  });

  it('denies playground creation to guests', () => {
    const access = resolveWorkspaceAccess({
      userId: baseInput.userId,
      workspaceId: baseInput.workspaceId,
      organizationId: baseInput.organizationId,
      role: 'GUEST',
    });
    expect(can(access, 'workspace:playground:create')).toBe(false);
    expect(can(access, 'workspace:read')).toBe(true);
  });
});
