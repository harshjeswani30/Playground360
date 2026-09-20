/**
 * The complete capability vocabulary.
 *
 * A capability is an atomic, checkable verb. Roles are just named bundles of
 * capabilities — all authorisation decisions in the product resolve to
 * `has(capability)` so that new roles never require touching call sites.
 */

export const CAPABILITIES = [
  // ---- Workspace scope -------------------------------------------------
  'workspace:read',
  'workspace:update',
  'workspace:delete',
  'workspace:settings:manage',
  'workspace:member:read',
  'workspace:member:invite',
  'workspace:member:remove',
  'workspace:member:role:update',
  'workspace:playground:create',
  'workspace:audit:read',

  // ---- Playground lifecycle -------------------------------------------
  'playground:read',
  'playground:update',
  'playground:delete',
  'playground:settings:manage',
  'playground:member:read',
  'playground:member:invite',
  'playground:member:remove',
  'playground:member:role:update',
  'playground:invite:manage',

  // ---- Canvas & objects -------------------------------------------------
  'object:read',
  'object:create',
  'object:update',
  'object:delete',
  'object:restore',
  /** May mutate objects created by someone else (moderation). */
  'object:mutate:any',
  'object:lock',
  /** May assign a frame/region to a specific participant. */
  'object:assign',

  // ---- Embedded applications -------------------------------------------
  'document:create',
  'document:update',
  'spreadsheet:create',
  'spreadsheet:update',
  'presentation:create',
  'presentation:update',
  'presentation:present',
  'code:create',
  'code:update',
  'code:execute',

  // ---- Files -------------------------------------------------------------
  'file:read',
  'file:upload',
  'file:update',
  'file:delete',
  'file:restore',

  // ---- Discussion ---------------------------------------------------------
  'comment:create',
  'comment:update:any',
  'comment:delete:any',
  'comment:resolve',
  'question:create',
  'question:answer',
  'question:resolve',
  'question:pin',
  'chat:send',

  // ---- Presenting ---------------------------------------------------------
  'presenter:claim',
  'presenter:grant',
  'presenter:revoke',
  /** May force other viewports to follow the presenter. */
  'follow:enforce',

  // ---- Live communication -------------------------------------------------
  'comm:audio:publish',
  'comm:video:publish',
  'comm:screen:publish',
  /** May ask another participant to turn on camera/mic (a request, never a force). */
  'comm:media:request',
  'comm:mute:others',
  'comm:participant:remove',

  // ---- Activity, audit, versions -----------------------------------------
  'activity:read',
  /** Read everyone's activity, not just your own. */
  'activity:read:all',
  'audit:read',
  'version:read',
  'version:restore',

  // ---- AI supervision -----------------------------------------------------
  'ai:configure',
  'ai:alert:read',
  'ai:alert:resolve',
  'ai:summary:request',

  // ---- Assignments ---------------------------------------------------------
  'assignment:create',
  'assignment:update',
  'assignment:delete',
  'assignment:submit',
  'assignment:grade',
  'assignment:read:all',

  // ---- Third-party integrations --------------------------------------------
  /** Connect your own Microsoft/Google/… account to this workspace. */
  'integration:connect',
  'integration:disconnect',
  /** Attach an external resource to a playground, or create one. */
  'integration:resource:add',
  'integration:resource:remove',
  /** Refresh a resource's cached metadata from the provider. */
  'integration:resource:sync',
  /** Workspace-wide enable/disable and scope restrictions (§50). */
  'integration:policy:manage',
] as const;

export type Capability = (typeof CAPABILITIES)[number];

export const CAPABILITY_SET: ReadonlySet<Capability> = new Set(CAPABILITIES);

export function isCapability(value: unknown): value is Capability {
  return typeof value === 'string' && CAPABILITY_SET.has(value as Capability);
}

/**
 * Capabilities that mutate shared playground state. These are the ones gated by
 * `editingMode` (RESTRICTED / LOCKED) — see `permissions/engine.ts`.
 *
 * Note that discussion verbs (`comment:create`, `question:create`, `chat:send`)
 * are intentionally NOT here: a locked canvas must still let a student ask a
 * question, which is a core classroom requirement.
 */
export const CANVAS_WRITE_CAPABILITIES: ReadonlySet<Capability> = new Set<Capability>([
  'object:create',
  'object:update',
  'object:delete',
  'object:restore',
  'object:mutate:any',
  'object:lock',
  'object:assign',
  'document:create',
  'document:update',
  'spreadsheet:create',
  'spreadsheet:update',
  'presentation:create',
  'presentation:update',
  'code:create',
  'code:update',
  'file:upload',
  'file:update',
  'file:delete',
  'file:restore',
  'version:restore',
  // Attaching a third-party resource changes shared canvas state, so a locked
  // canvas must block it exactly like drawing a shape would be blocked.
  'integration:resource:add',
  'integration:resource:remove',
]);

/** Capabilities a suspended/removed member keeps (i.e. none). */
export const EMPTY_CAPABILITIES: ReadonlySet<Capability> = new Set<Capability>();
