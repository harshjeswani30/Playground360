import { AppError } from '../errors.js';
import {
  CANVAS_WRITE_CAPABILITIES,
  EMPTY_CAPABILITIES,
  type Capability,
} from './capabilities.js';
import {
  PLAYGROUND_ROLE_CAPABILITIES,
  PRESENTER_CAPABILITIES,
  WORKSPACE_ESCALATION_ROLE,
  WORKSPACE_ROLE_CAPABILITIES,
} from './matrix.js';
import {
  playgroundRank,
  outranksInPlayground,
  type EditingMode,
  type PlaygroundRole,
  type WorkspaceRole,
} from './roles.js';

// ---------------------------------------------------------------------------
// Workspace access
// ---------------------------------------------------------------------------

export interface WorkspaceAccessInput {
  userId: string;
  workspaceId: string;
  organizationId: string;
  role: WorkspaceRole | null;
  /** Membership row exists but is deactivated/suspended. */
  suspended?: boolean;
}

export interface WorkspaceAccess {
  readonly userId: string;
  readonly workspaceId: string;
  readonly organizationId: string;
  readonly role: WorkspaceRole | null;
  readonly capabilities: ReadonlySet<Capability>;
  readonly isMember: boolean;
}

export function resolveWorkspaceAccess(input: WorkspaceAccessInput): WorkspaceAccess {
  const active = Boolean(input.role) && !input.suspended;
  return {
    userId: input.userId,
    workspaceId: input.workspaceId,
    organizationId: input.organizationId,
    role: active ? input.role : null,
    capabilities: active ? WORKSPACE_ROLE_CAPABILITIES[input.role as WorkspaceRole] : EMPTY_CAPABILITIES,
    isMember: active,
  };
}

// ---------------------------------------------------------------------------
// Playground access
// ---------------------------------------------------------------------------

export interface PlaygroundAccessInput {
  userId: string;
  playgroundId: string;
  workspaceId: string;
  organizationId: string;

  /** Explicit playground membership role, or null if not a member. */
  membershipRole: PlaygroundRole | null;
  /** Workspace role of the same user, used for escalation. */
  workspaceRole: WorkspaceRole | null;
  /** Workspace setting: may ADMINs administer playgrounds they don't own? */
  adminsCanManagePlaygrounds?: boolean;

  /** True when this user currently holds the presenter baton. */
  isPresenter?: boolean;
  /** Canvas write policy currently in force. */
  editingMode?: EditingMode;
  /** Membership row exists but the member is suspended by a host. */
  suspended?: boolean;
  /** Playground archived / soft-deleted: everything becomes read-only. */
  archived?: boolean;
}

export interface PlaygroundAccess {
  readonly userId: string;
  readonly playgroundId: string;
  readonly workspaceId: string;
  readonly organizationId: string;
  /** The role actually used for the decision, after escalation. */
  readonly role: PlaygroundRole | null;
  /** Explicit membership role before escalation (null == not a member). */
  readonly membershipRole: PlaygroundRole | null;
  readonly workspaceRole: WorkspaceRole | null;
  readonly viaWorkspaceEscalation: boolean;
  readonly isPresenter: boolean;
  readonly editingMode: EditingMode;
  readonly capabilities: ReadonlySet<Capability>;
  readonly isMember: boolean;
}

/**
 * Computes the effective capability set for one user in one playground.
 *
 * Resolution order:
 *   1. Suspended or archived  → read-only / nothing.
 *   2. Explicit membership role, else workspace escalation role, else none.
 *   3. Union with presenter elevation if the baton is held.
 *   4. Subtract canvas-write capabilities that `editingMode` forbids.
 *
 * This function is pure and shared by the web API, the realtime server and the
 * worker so a capability can never mean two different things in two services.
 */
export function resolvePlaygroundAccess(input: PlaygroundAccessInput): PlaygroundAccess {
  const editingMode: EditingMode = input.editingMode ?? 'OPEN';
  const adminsCanManage = input.adminsCanManagePlaygrounds ?? true;

  let role: PlaygroundRole | null = input.suspended ? null : input.membershipRole;
  let viaEscalation = false;

  if (!role && !input.suspended && input.workspaceRole) {
    const escalated = WORKSPACE_ESCALATION_ROLE[input.workspaceRole];
    const allowed = input.workspaceRole === 'OWNER' || (input.workspaceRole === 'ADMIN' && adminsCanManage);
    if (escalated && allowed) {
      role = escalated;
      viaEscalation = true;
    }
  }

  const base: Set<Capability> = role ? new Set(PLAYGROUND_ROLE_CAPABILITIES[role]) : new Set();

  const isPresenter = Boolean(input.isPresenter) && Boolean(role);
  if (isPresenter) {
    for (const capability of PRESENTER_CAPABILITIES) base.add(capability);
  }

  // `presenter:claim` is only meaningful while a grant is live. Holding the
  // role alone must never let a participant self-promote.
  if (!isPresenter && role && playgroundRank(role) < playgroundRank('CO_HOST')) {
    base.delete('presenter:claim');
  }

  applyEditingMode(base, { role, isPresenter, editingMode, archived: Boolean(input.archived) });

  return {
    userId: input.userId,
    playgroundId: input.playgroundId,
    workspaceId: input.workspaceId,
    organizationId: input.organizationId,
    role,
    membershipRole: input.suspended ? null : input.membershipRole,
    workspaceRole: input.workspaceRole,
    viaWorkspaceEscalation: viaEscalation,
    isPresenter,
    editingMode,
    capabilities: base,
    isMember: Boolean(role),
  };
}

function applyEditingMode(
  capabilities: Set<Capability>,
  ctx: { role: PlaygroundRole | null; isPresenter: boolean; editingMode: EditingMode; archived: boolean },
): void {
  if (ctx.archived) {
    for (const capability of CANVAS_WRITE_CAPABILITIES) capabilities.delete(capability);
    capabilities.delete('playground:delete');
    return;
  }

  if (ctx.editingMode === 'OPEN') return;

  const privileged =
    ctx.role === 'HOST' ||
    (ctx.editingMode === 'RESTRICTED' && (ctx.role === 'CO_HOST' || ctx.isPresenter));

  if (privileged) return;

  for (const capability of CANVAS_WRITE_CAPABILITIES) capabilities.delete(capability);
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

export interface CapabilityHolder {
  readonly capabilities: ReadonlySet<Capability>;
}

export function can(access: CapabilityHolder, capability: Capability): boolean {
  return access.capabilities.has(capability);
}

export function canAll(access: CapabilityHolder, capabilities: readonly Capability[]): boolean {
  return capabilities.every((capability) => access.capabilities.has(capability));
}

export function canAny(access: CapabilityHolder, capabilities: readonly Capability[]): boolean {
  return capabilities.some((capability) => access.capabilities.has(capability));
}

/** Throws a 403 AppError when the capability is missing. */
export function assertCan(access: CapabilityHolder, capability: Capability, message?: string): void {
  if (!can(access, capability)) {
    throw AppError.forbidden(message, { required: capability });
  }
}

// ---------------------------------------------------------------------------
// Object-level checks
// ---------------------------------------------------------------------------

export interface OwnedResource {
  createdById: string | null;
  locked?: boolean;
  /** Frame/region explicitly assigned to a participant. */
  assignedToId?: string | null;
}

/**
 * Whether `access` may mutate a specific resource.
 *
 * A PARTICIPANT may edit only what they created (or what was assigned to
 * them). Anyone with `object:mutate:any` may edit other people's work. Locked
 * resources additionally require `object:lock` to change.
 */
export function canMutateResource(
  access: PlaygroundAccess,
  resource: OwnedResource,
  writeCapability: Capability = 'object:update',
): boolean {
  if (!can(access, writeCapability)) return false;

  if (resource.locked && !can(access, 'object:lock')) return false;

  if (can(access, 'object:mutate:any')) return true;

  if (resource.createdById && resource.createdById === access.userId) return true;
  if (resource.assignedToId && resource.assignedToId === access.userId) return true;

  return false;
}

export function assertCanMutateResource(
  access: PlaygroundAccess,
  resource: OwnedResource,
  writeCapability: Capability = 'object:update',
  message?: string,
): void {
  if (!canMutateResource(access, resource, writeCapability)) {
    throw AppError.forbidden(
      message ?? 'You can only change content you created, unless a host gives you moderation access.',
      { required: writeCapability },
    );
  }
}

/**
 * Whether `actor` may act on `target` (remove, mute, demote). Hosts are
 * immune to everyone except themselves.
 */
export function canActOnMember(
  actor: PlaygroundAccess,
  target: { userId: string; role: PlaygroundRole },
): boolean {
  if (!actor.role) return false;
  if (actor.userId === target.userId) return true; // self-service (leave, self-mute)
  return outranksInPlayground(actor.role, target.role);
}

export function assertCanActOnMember(
  actor: PlaygroundAccess,
  target: { userId: string; role: PlaygroundRole },
): void {
  if (!canActOnMember(actor, target)) {
    throw AppError.forbidden('You cannot perform that action on a member at or above your role.');
  }
}

/**
 * Tenant isolation guard. Every data-layer read that crosses an org boundary
 * must call this — §49 of the spec.
 */
export function assertSameOrganization(
  access: { organizationId: string },
  resource: { organizationId: string },
): void {
  if (access.organizationId !== resource.organizationId) {
    // Deliberately 404, not 403: existence of another tenant's resource must
    // not be confirmable by probing.
    throw AppError.notFound();
  }
}
