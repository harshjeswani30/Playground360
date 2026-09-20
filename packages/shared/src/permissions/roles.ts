/**
 * Role definitions.
 *
 * Two independent role axes exist:
 *   1. Workspace roles  — who may administer the workspace and create playgrounds.
 *   2. Playground roles — who may do what inside one playground.
 *
 * They are deliberately separate: a workspace MEMBER can be HOST of their own
 * playground, and a workspace ADMIN can be a plain PARTICIPANT in someone
 * else's playground unless workspace escalation is enabled.
 */

export const WORKSPACE_ROLES = ['OWNER', 'ADMIN', 'MEMBER', 'GUEST'] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export const PLAYGROUND_ROLES = ['HOST', 'CO_HOST', 'EDITOR', 'PARTICIPANT', 'VIEWER'] as const;
export type PlaygroundRole = (typeof PLAYGROUND_ROLES)[number];

export const EDITING_MODES = ['OPEN', 'RESTRICTED', 'LOCKED'] as const;
/**
 * OPEN       — anyone with write capability may edit.
 * RESTRICTED — only HOST, CO_HOST and the active presenter may edit.
 * LOCKED     — only HOST may edit (e.g. during an exam or a formal demo).
 */
export type EditingMode = (typeof EDITING_MODES)[number];

/** Higher number == more authority. Used for "may A act on B?" checks. */
const WORKSPACE_RANK: Record<WorkspaceRole, number> = {
  GUEST: 0,
  MEMBER: 1,
  ADMIN: 2,
  OWNER: 3,
};

const PLAYGROUND_RANK: Record<PlaygroundRole, number> = {
  VIEWER: 0,
  PARTICIPANT: 1,
  EDITOR: 2,
  CO_HOST: 3,
  HOST: 4,
};

export function workspaceRank(role: WorkspaceRole | null | undefined): number {
  return role ? WORKSPACE_RANK[role] : -1;
}

export function playgroundRank(role: PlaygroundRole | null | undefined): number {
  return role ? PLAYGROUND_RANK[role] : -1;
}

export function isWorkspaceRole(value: unknown): value is WorkspaceRole {
  return typeof value === 'string' && (WORKSPACE_ROLES as readonly string[]).includes(value);
}

export function isPlaygroundRole(value: unknown): value is PlaygroundRole {
  return typeof value === 'string' && (PLAYGROUND_ROLES as readonly string[]).includes(value);
}

/**
 * An actor may only assign/modify roles strictly below their own, and may never
 * grant a role at or above themselves. This is the anti privilege-escalation
 * rule and is enforced server-side on every membership mutation.
 */
export function canAssignWorkspaceRole(actor: WorkspaceRole, target: WorkspaceRole): boolean {
  if (actor === 'OWNER') return target !== 'OWNER'; // ownership transfer is a separate, explicit flow
  return workspaceRank(actor) > workspaceRank(target);
}

export function canAssignPlaygroundRole(actor: PlaygroundRole, target: PlaygroundRole): boolean {
  if (actor === 'HOST') return target !== 'HOST'; // host transfer is a separate, explicit flow
  return playgroundRank(actor) > playgroundRank(target);
}

/** Whether `actor` outranks `target` and may therefore remove/mute/demote them. */
export function outranksInPlayground(actor: PlaygroundRole, target: PlaygroundRole): boolean {
  return playgroundRank(actor) > playgroundRank(target);
}

export const ROLE_LABELS: Record<PlaygroundRole, string> = {
  HOST: 'Host',
  CO_HOST: 'Co-host',
  EDITOR: 'Editor',
  PARTICIPANT: 'Participant',
  VIEWER: 'Viewer',
};

export const WORKSPACE_ROLE_LABELS: Record<WorkspaceRole, string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  MEMBER: 'Member',
  GUEST: 'Guest',
};

export const ROLE_DESCRIPTIONS: Record<PlaygroundRole, string> = {
  HOST: 'Full control: settings, members, permissions, AI supervision and deletion.',
  CO_HOST: 'Manages people and the session, but cannot delete the playground.',
  EDITOR: 'Full creative access plus moderation of other people’s content.',
  PARTICIPANT: 'Creates and edits their own content, asks questions, submits work.',
  VIEWER: 'Watches, asks questions and chats. Cannot change the canvas.',
};
