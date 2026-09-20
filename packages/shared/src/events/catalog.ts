/**
 * The typed activity-event catalogue (§63 of the product spec).
 *
 * Every meaningful state change in the product emits exactly one of these.
 * The catalogue is the single source of truth for four consumers:
 *
 *      User action
 *          ↓
 *      ActivityEvent
 *          ↓
 *      Event bus ──┬── realtime feed   (feed: true)
 *                  ├── activity table  (persist: true)
 *                  ├── audit log       (audit: true)
 *                  └── AI analyser     (ai: true)
 *
 * Adding an event means adding it here; the routing follows automatically.
 */

export const ACTIVITY_EVENT_TYPES = [
  // Presence / membership
  'USER_JOINED',
  'USER_LEFT',
  'MEMBER_INVITED',
  'MEMBER_JOINED',
  'MEMBER_REMOVED',
  'MEMBER_ROLE_CHANGED',
  'INVITE_LINK_CREATED',
  'INVITE_LINK_REVOKED',

  // Canvas
  'OBJECT_CREATED',
  'OBJECT_UPDATED',
  'OBJECT_DELETED',
  'OBJECT_RESTORED',
  'OBJECT_LOCKED',
  'OBJECT_UNLOCKED',
  'FRAME_CREATED',
  'FRAME_ASSIGNED',

  // Files
  'FILE_UPLOADED',
  'FILE_IMPORTED',
  'FILE_DELETED',
  'FILE_RESTORED',
  'FILE_DOWNLOADED',
  'FOLDER_CREATED',

  // Documents / sheets / slides
  'DOCUMENT_CREATED',
  'DOCUMENT_UPDATED',
  'SHEET_CREATED',
  'SHEET_UPDATED',
  'SLIDE_CREATED',
  'SLIDE_UPDATED',
  'SLIDE_DELETED',

  // Code
  'CODE_PROJECT_CREATED',
  'CODE_FILE_CREATED',
  'CODE_FILE_UPDATED',
  'CODE_FILE_DELETED',
  'CODE_FILE_RENAMED',
  'CODE_EXECUTED',

  // Discussion
  'COMMENT_CREATED',
  'COMMENT_RESOLVED',
  'COMMENT_DELETED',
  'QUESTION_CREATED',
  'QUESTION_ANSWERED',
  'QUESTION_RESOLVED',

  // Session control
  'PRESENTER_STARTED',
  'PRESENTER_STOPPED',
  'PRESENTATION_STARTED',
  'PRESENTATION_STOPPED',
  'FOLLOW_MODE_ENABLED',
  'FOLLOW_MODE_DISABLED',
  'PERMISSION_CHANGED',
  'EDITING_MODE_CHANGED',

  // Communication
  'CAMERA_ENABLED',
  'CAMERA_DISABLED',
  'MIC_ENABLED',
  'MIC_DISABLED',
  'SCREEN_SHARE_STARTED',
  'SCREEN_SHARE_STOPPED',
  'MEDIA_REQUESTED',
  'MEDIA_REQUEST_DECLINED',
  'HAND_RAISED',
  'HAND_LOWERED',

  // Assignments
  'ASSIGNMENT_CREATED',
  'ASSIGNMENT_UPDATED',
  'ASSIGNMENT_STARTED',
  'ASSIGNMENT_SUBMITTED',
  'ASSIGNMENT_GRADED',

  // Versions
  'VERSION_SNAPSHOT_CREATED',
  'VERSION_RESTORED',

  // AI
  'AI_SUPERVISION_ENABLED',
  'AI_SUPERVISION_DISABLED',
  'AI_RULE_CREATED',
  'AI_RULE_UPDATED',
  'AI_ALERT_CREATED',
  'AI_ALERT_RESOLVED',
  'AI_SUMMARY_GENERATED',

  // Playground lifecycle
  'PLAYGROUND_CREATED',
  'PLAYGROUND_UPDATED',
  'PLAYGROUND_ARCHIVED',
  'PLAYGROUND_RESTORED',
] as const;

export type ActivityEventType = (typeof ACTIVITY_EVENT_TYPES)[number];

export const EVENT_CATEGORIES = [
  'presence',
  'membership',
  'canvas',
  'files',
  'apps',
  'code',
  'discussion',
  'session',
  'communication',
  'assignment',
  'version',
  'ai',
  'lifecycle',
] as const;
export type EventCategory = (typeof EVENT_CATEGORIES)[number];

export const EVENT_SEVERITIES = ['debug', 'info', 'notice', 'warning', 'critical'] as const;
export type EventSeverity = (typeof EVENT_SEVERITIES)[number];

/** Target of an event — what the action was performed on. */
export const EVENT_TARGET_TYPES = [
  'playground',
  'workspace',
  'user',
  'object',
  'frame',
  'document',
  'spreadsheet',
  'presentation',
  'slide',
  'code_project',
  'code_file',
  'file',
  'folder',
  'comment',
  'question',
  'assignment',
  'submission',
  'ai_rule',
  'ai_alert',
  'version',
  'session',
] as const;
export type EventTargetType = (typeof EVENT_TARGET_TYPES)[number];

export interface EventDefinition {
  category: EventCategory;
  severity: EventSeverity;
  /** Write a row to `activity_events`. */
  persist: boolean;
  /** Write a row to `audit_logs` (security/compliance relevant). */
  audit: boolean;
  /** Surface in the floating live activity feed. */
  feed: boolean;
  /** Forward to the AI supervision analyser. */
  ai: boolean;
  /**
   * Collapse repeated occurrences by the same actor on the same target within
   * this many milliseconds into a single row. 0 == never collapse.
   * Keeps high-frequency edits from flooding the activity table (§28).
   */
  coalesceMs: number;
  /** Human-readable template. `{actor}` and `{target}` are substituted. */
  template: string;
}

const D = (
  category: EventCategory,
  template: string,
  overrides: Partial<Omit<EventDefinition, 'category' | 'template'>> = {},
): EventDefinition => ({
  category,
  template,
  severity: 'info',
  persist: true,
  audit: false,
  feed: true,
  ai: false,
  coalesceMs: 0,
  ...overrides,
});

export const EVENT_CATALOG: Record<ActivityEventType, EventDefinition> = {
  // ---- presence / membership ---------------------------------------------
  USER_JOINED: D('presence', '{actor} joined the playground', { ai: true }),
  USER_LEFT: D('presence', '{actor} left the playground', { ai: true }),
  MEMBER_INVITED: D('membership', '{actor} invited {target}', { audit: true, severity: 'notice' }),
  MEMBER_JOINED: D('membership', '{target} accepted an invitation', { audit: true, severity: 'notice' }),
  MEMBER_REMOVED: D('membership', '{actor} removed {target}', { audit: true, severity: 'warning' }),
  MEMBER_ROLE_CHANGED: D('membership', '{actor} changed {target}’s role', {
    audit: true,
    severity: 'notice',
  }),
  INVITE_LINK_CREATED: D('membership', '{actor} created an invite link', { audit: true, feed: false }),
  INVITE_LINK_REVOKED: D('membership', '{actor} revoked an invite link', { audit: true, feed: false }),

  // ---- canvas --------------------------------------------------------------
  OBJECT_CREATED: D('canvas', '{actor} created {target}', { ai: true, coalesceMs: 15_000 }),
  OBJECT_UPDATED: D('canvas', '{actor} edited {target}', {
    feed: false,
    ai: true,
    coalesceMs: 60_000,
  }),
  OBJECT_DELETED: D('canvas', '{actor} deleted {target}', { ai: true, coalesceMs: 15_000 }),
  OBJECT_RESTORED: D('canvas', '{actor} restored {target}', { ai: true }),
  OBJECT_LOCKED: D('canvas', '{actor} locked {target}', { feed: false }),
  OBJECT_UNLOCKED: D('canvas', '{actor} unlocked {target}', { feed: false }),
  FRAME_CREATED: D('canvas', '{actor} created frame {target}', { ai: true }),
  FRAME_ASSIGNED: D('canvas', '{actor} assigned {target}', { audit: true, severity: 'notice' }),

  // ---- files ----------------------------------------------------------------
  FILE_UPLOADED: D('files', '{actor} uploaded {target}', { ai: true, audit: true }),
  FILE_IMPORTED: D('files', '{actor} imported {target}', {
    ai: true,
    audit: true,
    severity: 'notice',
  }),
  FILE_DELETED: D('files', '{actor} deleted {target}', { audit: true, ai: true }),
  FILE_RESTORED: D('files', '{actor} restored {target}', { audit: true }),
  FILE_DOWNLOADED: D('files', '{actor} downloaded {target}', { feed: false, audit: true }),
  FOLDER_CREATED: D('files', '{actor} created folder {target}', { feed: false }),

  // ---- apps ------------------------------------------------------------------
  DOCUMENT_CREATED: D('apps', '{actor} created document {target}', { ai: true }),
  DOCUMENT_UPDATED: D('apps', '{actor} edited {target}', { feed: false, ai: true, coalesceMs: 120_000 }),
  SHEET_CREATED: D('apps', '{actor} created spreadsheet {target}', { ai: true }),
  SHEET_UPDATED: D('apps', '{actor} edited {target}', { feed: false, ai: true, coalesceMs: 120_000 }),
  SLIDE_CREATED: D('apps', '{actor} added a slide to {target}', { ai: true, coalesceMs: 30_000 }),
  SLIDE_UPDATED: D('apps', '{actor} edited a slide in {target}', {
    feed: false,
    ai: true,
    coalesceMs: 120_000,
  }),
  SLIDE_DELETED: D('apps', '{actor} deleted a slide from {target}', { ai: true }),

  // ---- code --------------------------------------------------------------------
  CODE_PROJECT_CREATED: D('code', '{actor} opened code workspace {target}', { ai: true }),
  CODE_FILE_CREATED: D('code', '{actor} created {target}', { ai: true }),
  CODE_FILE_UPDATED: D('code', '{actor} edited {target}', {
    feed: false,
    ai: true,
    coalesceMs: 120_000,
  }),
  CODE_FILE_DELETED: D('code', '{actor} deleted {target}', { ai: true }),
  CODE_FILE_RENAMED: D('code', '{actor} renamed {target}', { ai: true }),
  CODE_EXECUTED: D('code', '{actor} ran {target}', { ai: true, audit: true }),

  // ---- discussion ----------------------------------------------------------------
  COMMENT_CREATED: D('discussion', '{actor} added a comment', { ai: true }),
  COMMENT_RESOLVED: D('discussion', '{actor} resolved a comment', { feed: false }),
  COMMENT_DELETED: D('discussion', '{actor} deleted a comment', { audit: true, feed: false }),
  QUESTION_CREATED: D('discussion', '{actor} asked a question', { ai: true, severity: 'notice' }),
  QUESTION_ANSWERED: D('discussion', '{actor} answered a question', { ai: true }),
  QUESTION_RESOLVED: D('discussion', '{actor} resolved a question', { feed: false }),

  // ---- session -----------------------------------------------------------------------
  PRESENTER_STARTED: D('session', '{target} became presenter', { audit: true, severity: 'notice', ai: true }),
  PRESENTER_STOPPED: D('session', '{target} is no longer presenter', { audit: true, ai: true }),
  PRESENTATION_STARTED: D('session', '{actor} started presentation mode', { severity: 'notice', ai: true }),
  PRESENTATION_STOPPED: D('session', '{actor} stopped presentation mode', { ai: true }),
  FOLLOW_MODE_ENABLED: D('session', '{actor} turned on follow-the-presenter', { feed: false }),
  FOLLOW_MODE_DISABLED: D('session', '{actor} turned off follow-the-presenter', { feed: false }),
  PERMISSION_CHANGED: D('session', '{actor} changed permissions for {target}', {
    audit: true,
    severity: 'warning',
  }),
  EDITING_MODE_CHANGED: D('session', '{actor} changed the editing mode', {
    audit: true,
    severity: 'notice',
  }),

  // ---- communication ------------------------------------------------------------------
  CAMERA_ENABLED: D('communication', '{actor} turned their camera on', { feed: false, ai: true }),
  CAMERA_DISABLED: D('communication', '{actor} turned their camera off', { feed: false, ai: true }),
  MIC_ENABLED: D('communication', '{actor} unmuted', { feed: false }),
  MIC_DISABLED: D('communication', '{actor} muted', { feed: false }),
  SCREEN_SHARE_STARTED: D('communication', '{actor} started sharing their screen', {
    severity: 'notice',
    ai: true,
  }),
  SCREEN_SHARE_STOPPED: D('communication', '{actor} stopped sharing their screen', { ai: true }),
  MEDIA_REQUESTED: D('communication', '{actor} asked {target} to turn on their camera', {
    audit: true,
    severity: 'notice',
  }),
  MEDIA_REQUEST_DECLINED: D('communication', '{actor} declined the request', { audit: true, feed: false }),
  HAND_RAISED: D('communication', '{actor} raised their hand', { severity: 'notice' }),
  HAND_LOWERED: D('communication', '{actor} lowered their hand', { feed: false }),

  // ---- assignment -----------------------------------------------------------------------
  ASSIGNMENT_CREATED: D('assignment', '{actor} created assignment {target}', {
    audit: true,
    severity: 'notice',
  }),
  ASSIGNMENT_UPDATED: D('assignment', '{actor} updated assignment {target}', { audit: true }),
  ASSIGNMENT_STARTED: D('assignment', '{actor} started {target}', { ai: true, severity: 'notice' }),
  ASSIGNMENT_SUBMITTED: D('assignment', '{actor} submitted {target}', {
    ai: true,
    audit: true,
    severity: 'notice',
  }),
  ASSIGNMENT_GRADED: D('assignment', '{actor} graded {target}', { audit: true }),

  // ---- version --------------------------------------------------------------------------
  VERSION_SNAPSHOT_CREATED: D('version', 'A version of {target} was saved', {
    feed: false,
    ai: true,
  }),
  VERSION_RESTORED: D('version', '{actor} restored a version of {target}', {
    audit: true,
    severity: 'warning',
    ai: true,
  }),

  // ---- ai ---------------------------------------------------------------------------------
  AI_SUPERVISION_ENABLED: D('ai', '{actor} enabled AI supervision', {
    audit: true,
    severity: 'notice',
  }),
  AI_SUPERVISION_DISABLED: D('ai', '{actor} disabled AI supervision', {
    audit: true,
    severity: 'notice',
  }),
  AI_RULE_CREATED: D('ai', '{actor} added an AI supervision rule', { audit: true, feed: false }),
  AI_RULE_UPDATED: D('ai', '{actor} updated an AI supervision rule', { audit: true, feed: false }),
  AI_ALERT_CREATED: D('ai', 'AI flagged activity for {target}', {
    audit: true,
    severity: 'warning',
    ai: false,
  }),
  AI_ALERT_RESOLVED: D('ai', '{actor} resolved an AI alert', { audit: true, feed: false }),
  AI_SUMMARY_GENERATED: D('ai', '{actor} generated an AI summary for {target}', { feed: false }),

  // ---- lifecycle --------------------------------------------------------------------------
  PLAYGROUND_CREATED: D('lifecycle', '{actor} created the playground', { audit: true }),
  PLAYGROUND_UPDATED: D('lifecycle', '{actor} updated playground settings', { audit: true, feed: false }),
  PLAYGROUND_ARCHIVED: D('lifecycle', '{actor} archived the playground', {
    audit: true,
    severity: 'warning',
  }),
  PLAYGROUND_RESTORED: D('lifecycle', '{actor} restored the playground', { audit: true }),
};

export function isActivityEventType(value: unknown): value is ActivityEventType {
  return typeof value === 'string' && value in EVENT_CATALOG;
}

export function eventDefinition(type: ActivityEventType): EventDefinition {
  return EVENT_CATALOG[type];
}

/** All event types the AI analyser should receive. */
export const AI_RELEVANT_EVENTS: readonly ActivityEventType[] = ACTIVITY_EVENT_TYPES.filter(
  (type) => EVENT_CATALOG[type].ai,
);

/** All event types written to the audit log. */
export const AUDITED_EVENTS: readonly ActivityEventType[] = ACTIVITY_EVENT_TYPES.filter(
  (type) => EVENT_CATALOG[type].audit,
);
