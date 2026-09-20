import type { Capability } from './capabilities.js';
import type { PlaygroundRole, WorkspaceRole } from './roles.js';

/**
 * Role → capability bundles.
 *
 * Each playground role is defined as "the previous role plus these" so the
 * matrix stays readable and monotonic. The monotonicity is asserted by a unit
 * test (`permissions.test.ts`) — a higher-ranked role must never lose a
 * capability held by a lower one.
 */

const VIEWER: Capability[] = [
  'playground:read',
  'playground:member:read',
  'object:read',
  'file:read',
  'comment:create',
  'question:create',
  'chat:send',
  'activity:read',
  'version:read',
  'comm:audio:publish',
  'comm:video:publish',
  'presenter:claim', // gated separately: only usable while an explicit grant is active
];

const PARTICIPANT: Capability[] = [
  ...VIEWER,
  'object:create',
  'object:update',
  'object:delete',
  'document:create',
  'document:update',
  'spreadsheet:create',
  'spreadsheet:update',
  'presentation:create',
  'presentation:update',
  'code:create',
  'code:update',
  'code:execute',
  'file:upload',
  'file:update',
  'comm:screen:publish',
  'assignment:submit',
  // Participants may connect their own accounts and bring their own files in.
  // Disconnecting someone else's account is a different verb, held by CO_HOST.
  'integration:connect',
  'integration:disconnect',
  'integration:resource:add',
  'integration:resource:sync',
];

const EDITOR: Capability[] = [
  ...PARTICIPANT,
  'object:mutate:any',
  'object:restore',
  'object:lock',
  'file:delete',
  'file:restore',
  'comment:resolve',
  'comment:update:any',
  'question:answer',
  'version:restore',
  'presentation:present',
];

const CO_HOST: Capability[] = [
  ...EDITOR,
  'playground:update',
  'playground:settings:manage',
  'playground:member:invite',
  'playground:member:remove',
  'playground:member:role:update',
  'playground:invite:manage',
  'object:assign',
  'comment:delete:any',
  'question:resolve',
  'question:pin',
  'presenter:grant',
  'presenter:revoke',
  'follow:enforce',
  'comm:media:request',
  'comm:mute:others',
  'comm:participant:remove',
  'activity:read:all',
  'audit:read',
  'ai:alert:read',
  'ai:alert:resolve',
  'ai:summary:request',
  'assignment:create',
  'assignment:update',
  'assignment:grade',
  'assignment:read:all',
  // A host may remove a resource from the playground's canvas even when it is
  // not their own reference — but never touches another person's account.
  'integration:resource:remove',
];

const HOST: Capability[] = [
  ...CO_HOST,
  'playground:delete',
  'ai:configure',
  'assignment:delete',
];

export const PLAYGROUND_ROLE_CAPABILITIES: Record<PlaygroundRole, ReadonlySet<Capability>> = {
  VIEWER: new Set(VIEWER),
  PARTICIPANT: new Set(PARTICIPANT),
  EDITOR: new Set(EDITOR),
  CO_HOST: new Set(CO_HOST),
  HOST: new Set(HOST),
};

/**
 * Temporary elevation granted to whoever currently holds the presenter baton.
 * It is additive, revocable and never persisted as a role — §17 of the spec
 * requires presenter permission to be temporary and revocable at any time.
 */
export const PRESENTER_CAPABILITIES: ReadonlySet<Capability> = new Set<Capability>([
  'object:create',
  'object:update',
  'object:delete',
  'object:mutate:any',
  'document:update',
  'spreadsheet:update',
  'presentation:update',
  'presentation:present',
  'code:update',
  'comm:screen:publish',
  'follow:enforce',
]);

// ---------------------------------------------------------------------------
// Workspace scope
// ---------------------------------------------------------------------------

const WS_GUEST: Capability[] = ['workspace:read'];

const WS_MEMBER: Capability[] = [
  ...WS_GUEST,
  'workspace:member:read',
  'workspace:playground:create',
];

const WS_ADMIN: Capability[] = [
  ...WS_MEMBER,
  'workspace:update',
  'workspace:settings:manage',
  'workspace:member:invite',
  'workspace:member:remove',
  'workspace:member:role:update',
  'workspace:audit:read',
  // §50 — a workspace administrator decides which providers are allowed.
  'integration:policy:manage',
];

const WS_OWNER: Capability[] = [...WS_ADMIN, 'workspace:delete'];

export const WORKSPACE_ROLE_CAPABILITIES: Record<WorkspaceRole, ReadonlySet<Capability>> = {
  GUEST: new Set(WS_GUEST),
  MEMBER: new Set(WS_MEMBER),
  ADMIN: new Set(WS_ADMIN),
  OWNER: new Set(WS_OWNER),
};

/**
 * When a workspace OWNER/ADMIN opens a playground they are not a member of,
 * this is the effective playground role they are treated as. Workspace owners
 * need this to moderate; admins only get it when the workspace setting
 * `adminsCanManagePlaygrounds` is enabled.
 *
 * Every such implicit escalation is written to the audit log with
 * `source: 'workspace_escalation'` so it is never silent.
 */
export const WORKSPACE_ESCALATION_ROLE: Record<WorkspaceRole, PlaygroundRole | null> = {
  OWNER: 'HOST',
  ADMIN: 'CO_HOST',
  MEMBER: null,
  GUEST: null,
};
