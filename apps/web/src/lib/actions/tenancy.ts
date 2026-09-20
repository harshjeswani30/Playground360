'use server';

import { headers } from 'next/headers';
import {
  AppError,
  canAssignPlaygroundRole,
  canAssignWorkspaceRole,
  createId,
  createJoinCode,
  createToken,
  DEFAULT_PLAYGROUND_SETTINGS,
  slugify,
  workspaceRank,
  createWorkspaceSchema,
  createPlaygroundSchema,
  createInviteLinkSchema,
  createInvitationSchema,
  updatePlaygroundSchema,
  updateWorkspaceSchema,
  updatePlaygroundMemberSchema,
  assignablePlaygroundRoleSchema,
  type PlaygroundSettings,
  type PlaygroundRole,
  type WorkspaceRole as WorkspaceRoleValue,
} from '@playground/shared';
import { generateRawToken, hashToken, supabase } from '@playground/db';
import { requireUserId } from '@/lib/auth';
import { emitActivity } from '@/lib/activity';
import { enforceRateLimit } from '@/lib/rate-limit';
import { runAction, type ActionResult } from '@/lib/api';
import { sendInvitationEmail } from '@/lib/email';

/**
 * Tenancy actions: organizations, workspaces, playgrounds, invitations and
 * membership.
 *
 * Every action follows the same shape:
 *
 *   1. authenticate (requireUserId),
 *   2. resolve access from the database (never from the client),
 *   3. assert the capability,
 *   4. mutate,
 *   5. emit an activity event (audited where the catalogue says so).
 *
 * Role changes additionally go through `canAssign*Role`, which forbids anyone
 * from granting a role at or above their own — the anti-escalation rule (§5).
 */


async function requestInfo(): Promise<{ userAgent: string | null }> {
  const headerList = await headers();
  return { userAgent: headerList.get('user-agent') };
}

// ---------------------------------------------------------------------------
// Organizations & workspaces
// ---------------------------------------------------------------------------

export async function createWorkspaceAction(
  _previous: ActionResult<{ workspaceId: string }> | null,
  formData: FormData,
): Promise<ActionResult<{ workspaceId: string }>> {
  return runAction(async () => {
    const userId = await requireUserId();
    await enforceRateLimit('create', userId);

    const parsed = createWorkspaceSchema.parse({
      name: formData.get('name'),
      description: formData.get('description') || undefined,
      organizationId: formData.get('organizationId') || undefined,
    });

    // Sequential writes (PostgREST has no interactive transaction). The order
    // is chosen so a mid-way failure leaves no danglers a retry can't absorb:
    // org before its membership, workspace before its membership.
    const result = await (async () => {
      // Resolve or create the organization this workspace belongs to.
      let organizationId = parsed.organizationId ?? null;

      if (organizationId) {
        const { data: membership } = await supabase
          .from('organization_members')
          .select('role')
          .eq('organizationId', organizationId)
          .eq('userId', userId)
          .maybeSingle();
        // A workspace must live inside an organization the caller belongs to;
        // probing for someone else's organization id must fail closed.
        if (!membership) throw AppError.notFound('That organization could not be found.');
      } else {
        const { data: user } = await supabase
          .from('users')
          .select('name')
          .eq('id', userId)
          .maybeSingle();

        const organizationIdNew = createId('organization');
        await supabase.from('organizations').insert({
          id: organizationIdNew,
          // The first workspace doubles as the personal organization until
          // the user upgrades to a team structure.
          name: `${(user?.name as string) ?? 'My'}'s organization`,
          slug: await uniqueSlugSb('organization', slugify((user?.name as string) ?? 'my-org')),
        });
        await supabase.from('organization_members').insert({
          id: createId('membership'),
          organizationId: organizationIdNew,
          userId,
          role: 'OWNER',
        });
        organizationId = organizationIdNew;
      }

      const workspaceId = createId('workspace');
      const name = parsed.name;

      await supabase.from('workspaces').insert({
        id: workspaceId,
        organizationId,
        ownerId: userId,
        name,
        // Slug uniqueness is per organization.
        slug: await uniqueSlugSb('workspace', slugify(name), organizationId),
        description: parsed.description ?? null,
      });

      await supabase.from('workspace_members').insert({
        id: createId('membership'),
        workspaceId,
        userId,
        role: 'OWNER',
      });

      return { workspaceId, organizationId };
    })();

    await emitActivity({
      type: 'PLAYGROUND_CREATED',
      organizationId: result.organizationId,
      workspaceId: result.workspaceId,
      actor: await actorOf(userId),
      target: { type: 'workspace', id: result.workspaceId, label: parsed.name },
      metadata: { kind: 'workspace' },
      request: await requestInfo(),
    }).catch(() => undefined);

    return result;
  });
}

export async function updateWorkspaceAction(workspaceId: string, input: unknown): Promise<ActionResult<null>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const { requireWorkspaceAccess } = await import('@playground/db');
    const access = await requireWorkspaceAccess(userId, workspaceId);

    if (!access.capabilities.has('workspace:update')) {
      throw AppError.forbidden('Only workspace admins can change workspace settings.');
    }

    const parsed = updateWorkspaceSchema.parse(input);

    const { data: before } = await supabase
      .from('workspaces')
      .select('name, description, settings')
      .eq('id', workspaceId)
      .maybeSingle();

    const patch: Record<string, unknown> = {};
    if (parsed.name) patch.name = parsed.name;
    if (parsed.description !== undefined) patch.description = parsed.description;
    if (parsed.settings) {
      patch.settings = { ...((before?.settings as object) ?? {}), ...parsed.settings };
    }
    if (Object.keys(patch).length > 0) {
      await supabase.from('workspaces').update(patch).eq('id', workspaceId);
    }

    await emitActivity({
      type: 'PLAYGROUND_UPDATED',
      organizationId: access.organizationId,
      workspaceId,
      actor: await actorOf(userId),
      target: { type: 'workspace', id: workspaceId, label: parsed.name ?? before?.name ?? null },
      previousState: { name: before?.name, description: before?.description },
      newState: { name: parsed.name ?? before?.name },
      request: await requestInfo(),
    }).catch(() => undefined);

    return null;
  });
}

// ---------------------------------------------------------------------------
// Playgrounds
// ---------------------------------------------------------------------------

export async function createPlaygroundAction(
  _previous: ActionResult<{ playgroundId: string }> | null,
  formData: FormData,
): Promise<ActionResult<{ playgroundId: string }>> {
  return runAction(async () => {
    const userId = await requireUserId();
    await enforceRateLimit('create', userId);

    const parsed = createPlaygroundSchema.parse({
      workspaceId: formData.get('workspaceId'),
      name: formData.get('name'),
      description: formData.get('description') || undefined,
      kind: formData.get('kind') || undefined,
      settings: safeJson(formData.get('settings')),
      inviteEmails: parseEmailList(formData.get('inviteEmails')),
    });

    const { requireWorkspaceAccess } = await import('@playground/db');
    const access = await requireWorkspaceAccess(userId, parsed.workspaceId);

    if (!access.capabilities.has('workspace:playground:create')) {
      throw AppError.forbidden('You cannot create playgrounds in this workspace.');
    }

    const settings: PlaygroundSettings = {
      ...DEFAULT_PLAYGROUND_SETTINGS,
      ...parsed.settings,
    };

    // The checkbox on the creation dialog posts outside the settings JSON.
    if (formData.get('aiSupervision') === '1') {
      settings.aiSupervisionEnabled = true;
    }

    const playgroundId = createId('playground');

    // Playground row, then the creator's HOST membership. Sequential, since
    // PostgREST has no interactive transaction; the membership insert failing
    // would leave a playground with no members, which the owner can still
    // reach (owner is resolved from ownerId, not only membership).
    const { error: pgError } = await supabase.from('playgrounds').insert({
      id: playgroundId,
      organizationId: access.organizationId,
      workspaceId: parsed.workspaceId,
      ownerId: userId,
      name: parsed.name,
      description: parsed.description ?? null,
      kind: parsed.kind,
      visibility: settings.visibility,
      editingMode: settings.editingMode,
      aiSupervisionEnabled: settings.aiSupervisionEnabled,
      settings: settings as never,
    });
    if (pgError) throw AppError.internal('Playground create failed', pgError);

    await supabase.from('playground_members').insert({
      id: createId('membership'),
      playgroundId,
      userId,
      role: 'HOST',
    });

    await emitActivity({
      type: 'PLAYGROUND_CREATED',
      organizationId: access.organizationId,
      workspaceId: parsed.workspaceId,
      playgroundId,
      actor: await actorOf(userId),
      target: { type: 'playground', id: playgroundId, label: parsed.name },
      newState: { kind: parsed.kind, visibility: settings.visibility },
      request: await requestInfo(),
    }).catch(() => undefined);

    // Immediate invitations, if the creator listed any.
    if (parsed.inviteEmails && parsed.inviteEmails.length > 0) {
      await inviteByEmails({
        workspaceId: parsed.workspaceId,
        playgroundId,
        emails: parsed.inviteEmails,
        role: 'PARTICIPANT',
        inviterId: userId,
        organizationId: access.organizationId,
      });
    }

    return { playgroundId };
  });
}

export async function updatePlaygroundAction(playgroundId: string, input: unknown): Promise<ActionResult<null>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const { requirePlaygroundAccess } = await import('@playground/db');
    const { access, playground } = await requirePlaygroundAccess(userId, playgroundId);

    if (!access.capabilities.has('playground:update')) {
      throw AppError.forbidden('You cannot change this playground’s settings.');
    }

    const parsed = updatePlaygroundSchema.parse(input);

    const settingsPatch = (parsed.settings ?? {}) as Partial<PlaygroundSettings>;

    const pgPatch: Record<string, unknown> = {};
    if (parsed.name) pgPatch.name = parsed.name;
    if (parsed.description !== undefined) pgPatch.description = parsed.description;
    if (parsed.kind) pgPatch.kind = parsed.kind;
    if (Object.keys(settingsPatch).length > 0) {
      pgPatch.settings = { ...((playground.settings as object) ?? {}), ...settingsPatch };
    }
    if (settingsPatch.aiSupervisionEnabled !== undefined) {
      pgPatch.aiSupervisionEnabled = settingsPatch.aiSupervisionEnabled;
    }
    if (Object.keys(pgPatch).length > 0) {
      await supabase.from('playgrounds').update(pgPatch).eq('id', playgroundId);
    }

    // Supervision being switched on is a disclosure event (§61): participants
    // are told, via the activity stream, that their activity will be analysed.
    if (settingsPatch.aiSupervisionEnabled !== undefined && settingsPatch.aiSupervisionEnabled !== playground.aiSupervisionEnabled) {
      await emitActivity({
        type: settingsPatch.aiSupervisionEnabled ? 'AI_SUPERVISION_ENABLED' : 'AI_SUPERVISION_DISABLED',
        organizationId: access.organizationId,
        workspaceId: access.workspaceId,
        playgroundId,
        actor: await actorOf(userId),
        target: { type: 'playground', id: playgroundId, label: playground.name },
        request: await requestInfo(),
      }).catch(() => undefined);
    } else {
      await emitActivity({
        type: 'PLAYGROUND_UPDATED',
        organizationId: access.organizationId,
        workspaceId: access.workspaceId,
        playgroundId,
        actor: await actorOf(userId),
        target: { type: 'playground', id: playgroundId, label: parsed.name ?? playground.name },
        request: await requestInfo(),
      }).catch(() => undefined);
    }

    return null;
  });
}

export async function archivePlaygroundAction(playgroundId: string, archived: boolean): Promise<ActionResult<null>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const { requirePlaygroundAccess } = await import('@playground/db');
    const { access, playground } = await requirePlaygroundAccess(userId, playgroundId);

    if (!access.capabilities.has('playground:delete')) {
      throw AppError.forbidden('Only the host can archive this playground.');
    }

    await supabase
      .from('playgrounds')
      .update({ archivedAt: archived ? new Date().toISOString() : null })
      .eq('id', playgroundId);

    await emitActivity({
      type: archived ? 'PLAYGROUND_ARCHIVED' : 'PLAYGROUND_RESTORED',
      organizationId: access.organizationId,
      workspaceId: access.workspaceId,
      playgroundId,
      actor: await actorOf(userId),
      target: { type: 'playground', id: playgroundId, label: playground.name },
      request: await requestInfo(),
    }).catch(() => undefined);

    return null;
  });
}

export async function deletePlaygroundAction(playgroundId: string): Promise<ActionResult<null>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const { requirePlaygroundAccess } = await import('@playground/db');
    const { access, playground } = await requirePlaygroundAccess(userId, playgroundId);

    if (!access.capabilities.has('playground:delete')) {
      throw AppError.forbidden('Only the host can delete this playground.');
    }

    // Soft delete: canvas snapshots and activity history survive, and an
    // accidental deletion is recoverable by an operator.
    await supabase
      .from('playgrounds')
      .update({ deletedAt: new Date().toISOString() })
      .eq('id', playgroundId);

    await emitActivity({
      type: 'PLAYGROUND_ARCHIVED',
      organizationId: access.organizationId,
      workspaceId: access.workspaceId,
      playgroundId,
      actor: await actorOf(userId),
      target: { type: 'playground', id: playgroundId, label: playground.name },
      metadata: { deleted: true },
      request: await requestInfo(),
    }).catch(() => undefined);

    return null;
  });
}

// ---------------------------------------------------------------------------
// Membership
// ---------------------------------------------------------------------------

export async function updatePlaygroundMemberAction(
  playgroundId: string,
  targetUserId: string,
  input: unknown,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const { requirePlaygroundAccess } = await import('@playground/db');
    const { access } = await requirePlaygroundAccess(userId, playgroundId);

    if (!access.capabilities.has('playground:member:role:update')) {
      throw AppError.forbidden('You cannot change member roles in this playground.');
    }

    const parsed = updatePlaygroundMemberSchema.parse(input);

    const target = await loadPlaygroundMember(playgroundId, targetUserId);
    if (!target) throw AppError.notFound('That member is not part of this playground.');

    // The anti-escalation rule: no granting a role at or above your own, and
    // no acting on someone who outranks you.
    if (targetUserId !== userId && !canAssignPlaygroundRole(access.role ?? 'VIEWER', target.role)) {
      throw AppError.forbidden('You cannot change the role of a member at or above your level.');
    }

    if (parsed.role !== undefined) {
      if (!canAssignPlaygroundRole(access.role ?? 'VIEWER', parsed.role)) {
        throw AppError.forbidden('You cannot assign that role.');
      }

      await supabase.from('playground_members').update({ role: parsed.role }).eq('id', target.id);

      await emitActivity({
        type: 'MEMBER_ROLE_CHANGED',
        organizationId: access.organizationId,
        workspaceId: access.workspaceId,
        playgroundId,
        actor: await actorOf(userId),
        target: { type: 'user', id: targetUserId, label: target.userName },
        previousState: { role: target.role },
        newState: { role: parsed.role },
        request: await requestInfo(),
      }).catch(() => undefined);
    }

    if (parsed.suspended !== undefined) {
      await supabase
        .from('playground_members')
        .update({ suspendedAt: parsed.suspended ? new Date().toISOString() : null })
        .eq('id', target.id);

      await emitActivity({
        type: 'PERMISSION_CHANGED',
        organizationId: access.organizationId,
        workspaceId: access.workspaceId,
        playgroundId,
        actor: await actorOf(userId),
        target: { type: 'user', id: targetUserId, label: target.userName },
        metadata: { suspended: parsed.suspended },
        request: await requestInfo(),
      }).catch(() => undefined);
    }

    return null;
  });
}

/**
 * Loads a playground member plus the member's display name.
 *
 * Replaces the Prisma composite-key `findUnique` with the member's own name
 * fetched alongside — the activity events need it.
 */
async function loadPlaygroundMember(
  playgroundId: string,
  userId: string,
): Promise<{ id: string; role: PlaygroundRole; userName: string } | null> {
  const { data: member } = await supabase
    .from('playground_members')
    .select('id, role')
    .eq('playgroundId', playgroundId)
    .eq('userId', userId)
    .maybeSingle();
  if (!member) return null;

  const { data: user } = await supabase.from('users').select('name').eq('id', userId).maybeSingle();
  return {
    id: member.id as string,
    role: member.role as PlaygroundRole,
    userName: (user?.name as string) ?? 'Someone',
  };
}

export async function removePlaygroundMemberAction(
  playgroundId: string,
  targetUserId: string,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const { requirePlaygroundAccess } = await import('@playground/db');
    const { outranksInPlayground } = await import('@playground/shared');
    const { access } = await requirePlaygroundAccess(userId, playgroundId);

    if (!access.capabilities.has('playground:member:remove')) {
      throw AppError.forbidden('You cannot remove members from this playground.');
    }

    const target = await loadPlaygroundMember(playgroundId, targetUserId);
    if (!target) throw AppError.notFound('That member is not part of this playground.');

    // Hosts are immune to everyone except themselves.
    if (targetUserId !== userId && !outranksInPlayground(access.role ?? 'VIEWER', target.role)) {
      throw AppError.forbidden('You cannot remove a member at or above your level.');
    }

    await supabase.from('playground_members').delete().eq('id', target.id);

    await emitActivity({
      type: 'MEMBER_REMOVED',
      organizationId: access.organizationId,
      workspaceId: access.workspaceId,
      playgroundId,
      actor: await actorOf(userId),
      target: { type: 'user', id: targetUserId, label: target.userName },
      previousState: { role: target.role },
      request: await requestInfo(),
    }).catch(() => undefined);

    return null;
  });
}

export async function leavePlaygroundAction(playgroundId: string): Promise<ActionResult<null>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const { requirePlaygroundAccess } = await import('@playground/db');
    const { access, playground } = await requirePlaygroundAccess(userId, playgroundId);

    if (playground.ownerId === userId) {
      throw AppError.conflict(
        'You own this playground. Transfer ownership or delete it instead of leaving.',
      );
    }

    await supabase
      .from('playground_members')
      .delete()
      .eq('playgroundId', playgroundId)
      .eq('userId', userId);

    await emitActivity({
      type: 'MEMBER_REMOVED',
      organizationId: access.organizationId,
      workspaceId: access.workspaceId,
      playgroundId,
      actor: await actorOf(userId),
      target: { type: 'user', id: userId, label: null },
      metadata: { left: true },
      request: await requestInfo(),
    }).catch(() => undefined);

    return null;
  });
}

// ---------------------------------------------------------------------------
// Invitations (§7)
// ---------------------------------------------------------------------------

export async function createInviteLinkAction(
  playgroundId: string,
  input: unknown,
): Promise<ActionResult<{ token: string; url: string }>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const { requirePlaygroundAccess } = await import('@playground/db');
    const { access, playground } = await requirePlaygroundAccess(userId, playgroundId);

    if (!access.capabilities.has('playground:invite:manage')) {
      throw AppError.forbidden('You cannot manage invite links for this playground.');
    }

    const parsed = createInviteLinkSchema.parse(input);
    const rawToken = generateRawToken(24);

    await supabase.from('invitations').insert({
      id: createId('invitation'),
      workspaceId: access.workspaceId,
      playgroundId,
      kind: 'LINK',
      status: 'PENDING',
      tokenHash: hashToken(rawToken),
      playgroundRole: parsed.role,
      maxUses: parsed.maxUses,
      invitedById: userId,
      expiresAt: new Date(Date.now() + parsed.expiresInHours * 3_600_000).toISOString(),
    });

    await emitActivity({
      type: 'INVITE_LINK_CREATED',
      organizationId: access.organizationId,
      workspaceId: access.workspaceId,
      playgroundId,
      actor: await actorOf(userId),
      target: { type: 'playground', id: playgroundId, label: playground.name },
      metadata: { role: parsed.role, expiresInHours: parsed.expiresInHours },
      request: await requestInfo(),
    }).catch(() => undefined);

    return { token: rawToken, url: `/invite/${rawToken}` };
  });
}

export async function revokeInviteLinkAction(invitationId: string): Promise<ActionResult<null>> {
  return runAction(async () => {
    const userId = await requireUserId();

    const { data: invitation } = await supabase
      .from('invitations')
      .select('id, workspaceId, playgroundId, status')
      .eq('id', invitationId)
      .maybeSingle();
    if (!invitation) throw AppError.notFound();

    const { requirePlaygroundAccess, requireWorkspaceAccess } = await import('@playground/db');
    const access = invitation.playgroundId
      ? (await requirePlaygroundAccess(userId, invitation.playgroundId)).access
      : await requireWorkspaceAccess(userId, invitation.workspaceId);

    if (!access.capabilities.has('playground:invite:manage') && !access.capabilities.has('workspace:member:invite')) {
      throw AppError.forbidden('You cannot revoke this invitation.');
    }

    if (invitation.status !== 'PENDING') return null;

    await supabase
      .from('invitations')
      .update({ status: 'REVOKED', revokedAt: new Date().toISOString() })
      .eq('id', invitationId);

    await emitActivity({
      type: 'INVITE_LINK_REVOKED',
      organizationId: access.organizationId,
      workspaceId: access.workspaceId,
      playgroundId: invitation.playgroundId,
      actor: await actorOf(userId),
      request: await requestInfo(),
    }).catch(() => undefined);

    return null;
  });
}

export async function inviteByEmailsAction(
  playgroundId: string,
  input: unknown,
): Promise<ActionResult<{ invited: number }>> {
  return runAction(async () => {
    const userId = await requireUserId();
    await enforceRateLimit('invite', userId);

    const { requirePlaygroundAccess } = await import('@playground/db');
    const { access, playground } = await requirePlaygroundAccess(userId, playgroundId);

    if (!access.capabilities.has('playground:member:invite')) {
      throw AppError.forbidden('You cannot invite people to this playground.');
    }

    const parsed = createInvitationSchema.parse(input);

    const invited = await inviteByEmails({
      workspaceId: access.workspaceId,
      playgroundId,
      emails: parsed.emails,
      role: parsed.role,
      inviterId: userId,
      organizationId: access.organizationId,
      message: parsed.message,
      expiresInHours: parsed.expiresInHours,
      playgroundName: playground.name,
    });

    return { invited };
  });
}

/** Shared by the immediate-invite path in playground creation and explicit invites. */
async function inviteByEmails(options: {
  workspaceId: string;
  playgroundId: string;
  emails: string[];
  role: 'CO_HOST' | 'EDITOR' | 'PARTICIPANT' | 'VIEWER';
  inviterId: string;
  organizationId: string;
  message?: string;
  expiresInHours?: number;
  playgroundName?: string;
}): Promise<number> {
  const inviter = await actorOf(options.inviterId);
  const { data: workspace } = await supabase
    .from('workspaces')
    .select('name')
    .eq('id', options.workspaceId)
    .maybeSingle();

  const expiresAt = new Date(Date.now() + (options.expiresInHours ?? 24 * 7) * 3_600_000);
  let invited = 0;

  for (const email of options.emails) {
    const rawToken = generateRawToken(24);

    await supabase.from('invitations').insert({
      id: createId('invitation'),
      workspaceId: options.workspaceId,
      playgroundId: options.playgroundId,
      kind: 'EMAIL',
      status: 'PENDING',
      email,
      tokenHash: hashToken(rawToken),
      playgroundRole: options.role,
      message: options.message ?? null,
      invitedById: options.inviterId,
      expiresAt: expiresAt.toISOString(),
    });

    if (options.playgroundName) {
      await sendInvitationEmail({
        to: email,
        token: rawToken,
        inviterName: inviter?.name ?? 'Someone',
        playgroundName: options.playgroundName,
        workspaceName: (workspace?.name as string) ?? 'a workspace',
        message: options.message,
        role: String(options.role),
      }).catch(() => undefined);
    }

    await emitActivity({
      type: 'MEMBER_INVITED',
      organizationId: options.organizationId,
      workspaceId: options.workspaceId,
      playgroundId: options.playgroundId,
      actor: inviter,
      target: { type: 'user', id: null, label: email },
      metadata: { role: options.role, kind: 'email' },
      request: await requestInfo(),
    }).catch(() => undefined);

    invited += 1;
  }

  return invited;
}

/**
 * Accepts an invitation.
 *
 * Redeeming is idempotent-safe: a second accept of the same token is a no-op
 * rather than an error, because the invite page is also a bookmark people
 * revisit. Membership is granted at the invitation's role unless the person is
 * already a member at an equal-or-better role.
 */
export async function acceptInvitationAction(token: string): Promise<ActionResult<{
  playgroundId: string | null;
  workspaceId: string;
}>> {
  return runAction(async () => {
    const userId = await requireUserId();
    await enforceRateLimit('write', userId);

    if (typeof token !== 'string' || token.length < 16 || token.length > 200) {
      throw AppError.gone('That invitation link is not valid.');
    }

    const invitation = await loadInvitationByToken(token);
    if (!invitation) throw AppError.gone('That invitation link is not valid.');
    if (invitation.status === 'REVOKED') throw AppError.gone('That invitation has been revoked.');
    if (new Date(invitation.expiresAt) < new Date()) throw AppError.gone('That invitation has expired.');
    if (invitation.maxUses !== null && invitation.usedCount >= invitation.maxUses) {
      throw AppError.gone('That invitation link has been used up.');
    }

    // Membership in the workspace is implied by any invitation.
    const workspaceRole = invitation.workspaceRole ?? 'MEMBER';
    const { data: existingWorkspaceMembership } = await supabase
      .from('workspace_members')
      .select('id, role')
      .eq('workspaceId', invitation.workspaceId)
      .eq('userId', userId)
      .maybeSingle();

    if (!existingWorkspaceMembership) {
      await supabase.from('workspace_members').insert({
        id: createId('membership'),
        workspaceId: invitation.workspaceId,
        userId,
        role: workspaceRole,
        invitedById: invitation.invitedById,
      });
    } else if (
      workspaceRank(workspaceRole as WorkspaceRoleValue) >
        workspaceRank(existingWorkspaceMembership.role as WorkspaceRoleValue) &&
      canAssignWorkspaceRole('OWNER', workspaceRole as WorkspaceRoleValue)
    ) {
      await supabase
        .from('workspace_members')
        .update({ role: workspaceRole })
        .eq('id', existingWorkspaceMembership.id as string);
    }

    let playgroundId: string | null = null;

    if (invitation.playgroundId) {
      playgroundId = invitation.playgroundId;
      const role = invitation.playgroundRole ?? 'PARTICIPANT';

      const { data: existing } = await supabase
        .from('playground_members')
        .select('id, suspendedAt')
        .eq('playgroundId', playgroundId)
        .eq('userId', userId)
        .maybeSingle();

      if (!existing) {
        await supabase.from('playground_members').insert({
          id: createId('membership'),
          playgroundId,
          userId,
          role,
          invitedById: invitation.invitedById,
        });
      } else if (existing.suspendedAt) {
        // Redeeming a fresh invitation is a legitimate path back in after a
        // suspension, as far as the host's link is concerned.
        await supabase
          .from('playground_members')
          .update({ suspendedAt: null })
          .eq('id', existing.id as string);
      }

      const { data: playground } = await supabase
        .from('playgrounds')
        .select('name, organizationId, workspaceId')
        .eq('id', playgroundId)
        .maybeSingle();

      if (playground && !existing) {
        await emitActivity({
          type: 'MEMBER_JOINED',
          organizationId: playground.organizationId as string,
          workspaceId: playground.workspaceId as string,
          playgroundId,
          actor: await actorOf(userId),
          target: { type: 'playground', id: playgroundId, label: playground.name as string },
          metadata: { via: 'invitation' },
          request: await requestInfo(),
        }).catch(() => undefined);
      }
    }

    await supabase
      .from('invitations')
      .update({
        status: 'ACCEPTED',
        acceptedById: userId,
        acceptedAt: new Date().toISOString(),
        usedCount: invitation.usedCount + 1,
      })
      .eq('id', invitation.id);

    return { playgroundId, workspaceId: invitation.workspaceId };
  });
}

/** Preview of an invitation before sign-in/accept, used by the /invite page. */
export async function getInvitationPreview(token: string): Promise<ActionResult<{
  playgroundName: string | null;
  workspaceName: string;
  inviterName: string;
  role: string | null;
  status: string;
  expiresAt: string;
  valid: boolean;
}>> {
  return runAction(async () => {
    if (typeof token !== 'string' || token.length < 16 || token.length > 200) {
      throw AppError.gone('That invitation link is not valid.');
    }

    const invitation = await loadInvitationByToken(token);

    if (!invitation) throw AppError.gone('That invitation link is not valid.');

    const valid =
      invitation.status === 'PENDING' &&
      new Date(invitation.expiresAt) > new Date() &&
      (invitation.maxUses === null || invitation.usedCount < invitation.maxUses);

    const { data: inviter } = await supabase
      .from('users')
      .select('name')
      .eq('id', invitation.invitedById)
      .maybeSingle();

    const { data: ws } = await supabase
      .from('workspaces')
      .select('name')
      .eq('id', invitation.workspaceId)
      .maybeSingle();

    const { data: pg } = invitation.playgroundId
      ? await supabase
          .from('playgrounds')
          .select('name')
          .eq('id', invitation.playgroundId)
          .maybeSingle()
      : { data: null };

    return {
      playgroundName: (pg?.name as string | null) ?? null,
      workspaceName: (ws?.name as string) ?? 'a workspace',
      inviterName: (inviter?.name as string) ?? 'Someone',
      role: invitation.playgroundRole ?? invitation.workspaceRole,
      status: invitation.status,
      expiresAt: new Date(invitation.expiresAt).toISOString(),
      valid,
    };
  });
}

// ---------------------------------------------------------------------------
// Realtime token
// ---------------------------------------------------------------------------

export async function mintRealtimeToken(
  kind: 'playground' | 'document' | 'spreadsheet' | 'presentation' | 'code',
  entityId: string,
): Promise<ActionResult<{ token: string; room: string; playgroundId: string }>> {
  return runAction(async () => {
    const userId = await requireUserId();
    await enforceRateLimit('realtimeToken', userId);

    const { signRealtimeToken, roomId, presenceColorFor } = await import('@playground/shared');
    const { requirePlaygroundAccess, requireAppAccess } = await import('@playground/db');

    const secret = process.env.REALTIME_SHARED_SECRET;
    if (!secret || secret.length < 16) {
      throw AppError.dependencyUnavailable('REALTIME_SHARED_SECRET is not configured');
    }

    // Resolve which playground this room belongs to, then run the full
    // authorisation check against it. The token carries identity and room
    // binding only; authority is always re-checked at connect time.
    let access;
    if (kind === 'playground') {
      access = await requirePlaygroundAccess(userId, entityId);
    } else {
      access = await requireAppAccess(userId, kind, entityId);
    }

    if (!access.access.isMember) throw AppError.forbidden();

    const room = roomId(kind, entityId);
    const actor = await actorOf(userId);

    const token = await signRealtimeToken(
      {
        sub: userId,
        room,
        kind,
        pid: access.access.playgroundId,
        wid: access.access.workspaceId,
        oid: access.access.organizationId,
        role: access.access.role ?? 'VIEWER',
        wrole: access.access.workspaceRole,
        name: actor?.name ?? 'Member',
        avatar: actor?.avatarUrl ?? null,
        color: actor?.color ?? presenceColorFor(userId),
      },
      secret,
      Number(process.env.REALTIME_TOKEN_TTL_SECONDS ?? 120),
    );

    return { token, room, playgroundId: access.access.playgroundId };
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Loads an invitation by its token hash.
 *
 * The composite lookups Prisma expressed as `findUnique({ where: { a_b } })`
 * become explicit `.eq()` pairs, and the joined workspace/playground names are
 * fetched by the callers that need them.
 */
async function loadInvitationByToken(token: string) {
  const { data } = await supabase
    .from('invitations')
    .select(
      'id, workspaceId, playgroundId, status, expiresAt, playgroundRole, workspaceRole, maxUses, usedCount, invitedById',
    )
    .eq('tokenHash', hashToken(token))
    .maybeSingle();
  if (!data) return null;
  return {
    ...data,
    workspaceId: data.workspaceId as string,
    playgroundId: (data.playgroundId as string | null) ?? null,
    status: data.status as string,
    expiresAt: data.expiresAt as string,
    playgroundRole: (data.playgroundRole as string | null) ?? null,
    workspaceRole: (data.workspaceRole as string | null) ?? null,
    maxUses: (data.maxUses as number | null) ?? null,
    usedCount: (data.usedCount as number) ?? 0,
    invitedById: data.invitedById as string,
  };
}

async function actorOf(userId: string) {
  const { data: user } = await supabase
    .from('users')
    .select('id, name, avatar_url, color')
    .eq('id', userId)
    .maybeSingle();
  return user
    ? { id: user.id as string, name: user.name as string, avatarUrl: (user.avatar_url as string | null) ?? null, color: user.color as string }
    : { id: userId, name: 'Someone', avatarUrl: null, color: null };
}

/**
 * Finds a slug not already taken.
 *
 * Sequential existence checks against Supabase; workspace slugs are unique per
 * organization, organization slugs globally.
 */
async function uniqueSlugSb(
  model: 'organization' | 'workspace',
  base: string,
  scopeId?: string,
): Promise<string> {
  const cleaned = base || 'workspace';
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = attempt === 0 ? cleaned : `${cleaned}-${createJoinCode(4).toLowerCase()}`;

    const query =
      model === 'organization'
        ? supabase.from('organizations').select('id').eq('slug', candidate).maybeSingle()
        : supabase
            .from('workspaces')
            .select('id')
            .eq('slug', candidate)
            .eq('organizationId', scopeId as string)
            .maybeSingle();

    const { data: taken } = await query;
    if (!taken) return candidate;
  }
  return `${cleaned}-${createJoinCode(8).toLowerCase()}`;
}

function safeJson(value: FormDataEntryValue | null): unknown {
  if (typeof value !== 'string' || value === '') return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function parseEmailList(value: FormDataEntryValue | null): string[] | undefined {
  if (typeof value !== 'string' || value === '') return undefined;
  return value
    .split(/[\s,;]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => /.+@.+\..+/.test(entry))
    .slice(0, 200);
}

