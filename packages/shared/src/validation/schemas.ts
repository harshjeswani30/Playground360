import { z } from 'zod';
import {
  assignablePlaygroundRoleSchema,
  assignableWorkspaceRoleSchema,
  displayNameSchema,
  editingModeSchema,
  emailSchema,
  hexColorSchema,
  idSchema,
  passwordSchema,
  playgroundRoleSchema,
  richTextSchema,
  shortTextSchema,
  slugSchema,
  urlSchema,
  viewportSchema,
} from './primitives.js';

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export const signUpSchema = z
  .object({
    name: displayNameSchema,
    email: emailSchema,
    password: passwordSchema,
    confirmPassword: z.string(),
    /** Optional invitation token being redeemed at sign-up time. */
    inviteToken: z.string().max(200).optional(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })
  .refine((data) => !data.password.toLowerCase().includes(data.email.split('@')[0]!.toLowerCase()), {
    message: 'Password must not contain your email name',
    path: ['password'],
  });

export const signInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password').max(200),
});

export const requestPasswordResetSchema = z.object({ email: emailSchema });

export const resetPasswordSchema = z
  .object({
    token: z.string().min(32).max(200),
    password: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export const verifyEmailSchema = z.object({ token: z.string().min(32).max(200) });

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(200),
    password: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export const updateProfileSchema = z.object({
  name: displayNameSchema.optional(),
  avatarUrl: urlSchema.nullable().optional(),
  /** IANA timezone, used for activity timelines. */
  timezone: z.string().max(64).optional(),
});

// ---------------------------------------------------------------------------
// Organization & workspace
// ---------------------------------------------------------------------------

export const createOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: slugSchema.optional(),
});

export const createWorkspaceSchema = z.object({
  organizationId: idSchema.optional(),
  name: z.string().trim().min(2, 'Give the workspace a name').max(120),
  description: shortTextSchema.optional(),
  slug: slugSchema.optional(),
  avatarUrl: urlSchema.nullable().optional(),
});

export const updateWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: shortTextSchema.nullable().optional(),
  avatarUrl: urlSchema.nullable().optional(),
  settings: z
    .object({
      adminsCanManagePlaygrounds: z.boolean().optional(),
      membersCanCreatePlaygrounds: z.boolean().optional(),
      defaultPlaygroundVisibility: z.enum(['PRIVATE', 'WORKSPACE']).optional(),
      allowGuestInvites: z.boolean().optional(),
    })
    .optional(),
});

export const inviteWorkspaceMemberSchema = z.object({
  email: emailSchema,
  role: assignableWorkspaceRoleSchema.default('MEMBER'),
});

export const updateWorkspaceMemberSchema = z.object({
  role: assignableWorkspaceRoleSchema,
});

// ---------------------------------------------------------------------------
// Playground
// ---------------------------------------------------------------------------

export const playgroundKindSchema = z.enum(['GENERAL', 'CLASSROOM', 'OFFICE', 'WORKSHOP']);

export const playgroundSettingsSchema = z.object({
  // access
  visibility: z.enum(['PRIVATE', 'WORKSPACE']).default('PRIVATE'),
  defaultRole: assignablePlaygroundRoleSchema.default('PARTICIPANT'),
  joinApproval: z.boolean().default(false),

  // collaboration
  editingMode: editingModeSchema.default('OPEN'),
  allowParticipantUploads: z.boolean().default(true),
  allowParticipantApps: z.boolean().default(true),
  allowCodeExecution: z.boolean().default(true),

  // communication
  audioEnabled: z.boolean().default(true),
  videoEnabled: z.boolean().default(true),
  screenShareEnabled: z.boolean().default(true),
  chatEnabled: z.boolean().default(true),
  /**
   * A policy, not a capability: the client shows a persistent prompt, but the
   * browser permission model still requires the participant to consent (§15).
   */
  cameraPolicy: z.enum(['OPTIONAL', 'REQUESTED', 'REQUIRED']).default('OPTIONAL'),
  participantsCanUnmuteThemselves: z.boolean().default(true),

  // activity
  activityFeedEnabled: z.boolean().default(true),
  activityRetentionDays: z.number().int().min(1).max(3650).default(365),

  // AI supervision — disclosed to participants when enabled (§61)
  aiSupervisionEnabled: z.boolean().default(false),
  /**
   * Whether the standing "AI supervision is on" line is drawn on the canvas.
   * The owner opts in per playground; hidden by default so the canvas stays
   * clean unless the host chooses the disclosure. Supervision itself still
   * runs regardless of this display setting, and enabling/disabling it is
   * always announced in the activity feed.
   */
  showSupervisionNotice: z.boolean().default(false),
  aiMonitoringLevel: z.enum(['OFF', 'LOW', 'STANDARD', 'STRICT']).default('STANDARD'),
  aiAlertThreshold: z.enum(['ALL', 'MEDIUM_AND_ABOVE', 'HIGH_ONLY']).default('MEDIUM_AND_ABOVE'),

  // canvas
  gridEnabled: z.boolean().default(false),
  snapEnabled: z.boolean().default(true),
  background: z.enum(['CREAM_PAPER', 'PLAIN', 'GRID', 'DOTS', 'RULED']).default('CREAM_PAPER'),
});

export type PlaygroundSettings = z.infer<typeof playgroundSettingsSchema>;

export const DEFAULT_PLAYGROUND_SETTINGS: PlaygroundSettings = playgroundSettingsSchema.parse({});

export const createPlaygroundSchema = z.object({
  workspaceId: idSchema,
  name: z.string().trim().min(1, 'Give the playground a name').max(140),
  description: shortTextSchema.optional(),
  kind: playgroundKindSchema.default('GENERAL'),
  settings: playgroundSettingsSchema.partial().optional(),
  /** Emails to invite immediately after creation. */
  inviteEmails: z.array(emailSchema).max(200).optional(),
});

export const updatePlaygroundSchema = z.object({
  name: z.string().trim().min(1).max(140).optional(),
  description: shortTextSchema.nullable().optional(),
  kind: playgroundKindSchema.optional(),
  settings: playgroundSettingsSchema.partial().optional(),
});

export const updatePlaygroundMemberSchema = z.object({
  role: assignablePlaygroundRoleSchema.optional(),
  suspended: z.boolean().optional(),
});

// ---------------------------------------------------------------------------
// Invitations
// ---------------------------------------------------------------------------

export const createInvitationSchema = z.object({
  emails: z.array(emailSchema).min(1, 'Add at least one email').max(200),
  role: assignablePlaygroundRoleSchema.default('PARTICIPANT'),
  message: shortTextSchema.optional(),
  expiresInHours: z.number().int().min(1).max(24 * 30).default(24 * 7),
});

export const createInviteLinkSchema = z.object({
  role: assignablePlaygroundRoleSchema.default('PARTICIPANT'),
  expiresInHours: z.number().int().min(1).max(24 * 30).default(24 * 7),
  /** null == unlimited uses. */
  maxUses: z.number().int().min(1).max(1000).nullable().default(null),
});

export const acceptInvitationSchema = z.object({
  token: z.string().min(16).max(200),
});

// ---------------------------------------------------------------------------
// Canvas
// ---------------------------------------------------------------------------

export const assignFrameSchema = z.object({
  frameId: idSchema,
  userId: idSchema.nullable(),
});

export const lockObjectsSchema = z.object({
  objectIds: z.array(z.string().min(1).max(64)).min(1).max(500),
  locked: z.boolean(),
});

// ---------------------------------------------------------------------------
// Discussion
// ---------------------------------------------------------------------------

export const createCommentSchema = z.object({
  body: z.string().trim().min(1, 'Write something').max(5000),
  /** Canvas object / app entity this comment is anchored to. */
  targetType: z.enum(['object', 'document', 'spreadsheet', 'presentation', 'code_file', 'file']),
  targetId: z.string().min(1).max(64),
  /** Anchor position within the target, for pin placement. */
  anchor: z.object({ x: z.number().finite(), y: z.number().finite() }).optional(),
  parentId: idSchema.optional(),
  mentions: z.array(idSchema).max(50).optional(),
});

export const createQuestionSchema = z.object({
  body: z.string().trim().min(1, 'Write your question').max(2000),
  targetType: z.enum(['object', 'document', 'spreadsheet', 'presentation', 'code_file', 'playground']),
  targetId: z.string().min(1).max(64).nullable(),
  anchor: z.object({ x: z.number().finite(), y: z.number().finite() }).optional(),
});

export const answerQuestionSchema = z.object({
  body: z.string().trim().min(1).max(5000),
});

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

export const requestUploadSchema = z.object({
  playgroundId: idSchema,
  folderId: idSchema.nullable().optional(),
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(255)
    // Reject path traversal and separators before the name reaches storage.
    .refine((value) => !/[\\/]|(^\.\.?$)/.test(value), { message: 'Invalid file name' }),
  mimeType: z.string().trim().min(1).max(255),
  sizeBytes: z.number().int().min(1),
  /** Where to place the resulting object on the canvas, if any. */
  placement: z.object({ x: z.number().finite(), y: z.number().finite() }).optional(),
});

export const completeUploadSchema = z.object({
  fileId: idSchema,
  /** Client-computed checksum, verified server-side against storage metadata. */
  checksum: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});

export const createFolderSchema = z.object({
  playgroundId: idSchema,
  name: z.string().trim().min(1).max(120),
  parentId: idSchema.nullable().optional(),
});

export const renameFileSchema = z.object({
  name: z.string().trim().min(1).max(255),
});

export const moveFileSchema = z.object({
  folderId: idSchema.nullable(),
});

// ---------------------------------------------------------------------------
// Apps
// ---------------------------------------------------------------------------

export const createAppSchema = z.object({
  playgroundId: idSchema,
  kind: z.enum(['document', 'spreadsheet', 'presentation', 'code']),
  title: z.string().trim().min(1).max(200).default('Untitled'),
  /** Canvas placement for the app window. */
  placement: z
    .object({
      x: z.number().finite(),
      y: z.number().finite(),
      width: z.number().finite().min(200).max(8000).optional(),
      height: z.number().finite().min(160).max(8000).optional(),
    })
    .optional(),
  /** For code projects: the starter template to scaffold. */
  template: z.enum(['blank', 'node', 'python', 'web', 'java', 'cpp', 'sql']).optional(),
});

export const renameAppSchema = z.object({ title: z.string().trim().min(1).max(200) });

export const CODE_LANGUAGES = [
  'javascript',
  'typescript',
  'python',
  'java',
  'c',
  'cpp',
  'html',
  'css',
  'sql',
  'json',
  'markdown',
  'plaintext',
] as const;

export const codeLanguageSchema = z.enum(CODE_LANGUAGES);

export const createCodeFileSchema = z.object({
  path: z
    .string()
    .trim()
    .min(1)
    .max(400)
    .refine((value) => !value.includes('..') && !value.startsWith('/') && !/[\\]/.test(value), {
      message: 'Invalid path',
    }),
  language: codeLanguageSchema.optional(),
  content: z.string().max(2_000_000).optional(),
});

export const executeCodeSchema = z.object({
  projectId: idSchema,
  /** Entry file path within the project. */
  entry: z.string().trim().min(1).max(400),
  language: codeLanguageSchema,
  stdin: z.string().max(64_000).optional(),
});

// ---------------------------------------------------------------------------
// Assignments & AI
// ---------------------------------------------------------------------------

export const createAssignmentSchema = z.object({
  playgroundId: idSchema,
  title: z.string().trim().min(1, 'Give the assignment a title').max(200),
  instructions: richTextSchema,
  /** Expected workflow steps, used by the AI to judge process (§36). */
  expectedWorkflow: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
  /** Explicit restrictions, e.g. "do not import a completed model". */
  restrictions: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
  dueAt: z.string().datetime({ offset: true }).nullable().optional(),
  aiMonitoringEnabled: z.boolean().default(false),
  aiAlertThreshold: z.enum(['ALL', 'MEDIUM_AND_ABOVE', 'HIGH_ONLY']).default('MEDIUM_AND_ABOVE'),
  assigneeIds: z.array(idSchema).max(500).optional(),
});

export const updateAssignmentSchema = createAssignmentSchema.partial().omit({ playgroundId: true });

export const submitAssignmentSchema = z.object({
  note: shortTextSchema.optional(),
  fileIds: z.array(idSchema).max(50).optional(),
  objectIds: z.array(z.string().max(64)).max(200).optional(),
});

export const gradeSubmissionSchema = z.object({
  score: z.number().min(0).max(1000).nullable().optional(),
  feedback: richTextSchema.optional(),
  status: z.enum(['SUBMITTED', 'REVIEWED', 'RETURNED', 'ACCEPTED']).optional(),
});

export const createAiRuleSchema = z.object({
  playgroundId: idSchema,
  assignmentId: idSchema.nullable().optional(),
  /** The teacher's natural-language instruction (§32). */
  instruction: z.string().trim().min(10, 'Describe what the AI should watch for').max(4000),
  enabled: z.boolean().default(true),
});

export const resolveAiAlertSchema = z.object({
  /** Teacher's judgement — feeds back into future rule interpretation (§35). */
  outcome: z.enum(['VALID', 'FALSE_POSITIVE', 'NEEDS_REVIEW', 'DISMISSED']),
  note: shortTextSchema.optional(),
});

export const aiSummarySchema = z.object({
  playgroundId: idSchema,
  /** Whose work to summarise. */
  userId: idSchema,
  assignmentId: idSchema.nullable().optional(),
  since: z.string().datetime({ offset: true }).nullable().optional(),
});

export const aiQuerySchema = z.object({
  playgroundId: idSchema,
  question: z.string().trim().min(3).max(1000),
});

// ---------------------------------------------------------------------------
// Activity & audit queries
// ---------------------------------------------------------------------------

export const activityQuerySchema = z.object({
  playgroundId: idSchema.optional(),
  workspaceId: idSchema.optional(),
  userId: idSchema.optional(),
  types: z.array(z.string().max(64)).max(40).optional(),
  categories: z.array(z.string().max(32)).max(20).optional(),
  severity: z.enum(['debug', 'info', 'notice', 'warning', 'critical']).optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  aiFlagged: z.boolean().optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

// ---------------------------------------------------------------------------
// Realtime token issuance
// ---------------------------------------------------------------------------

export const realtimeTokenRequestSchema = z.object({
  kind: z.enum(['playground', 'document', 'spreadsheet', 'presentation', 'code']),
  entityId: idSchema,
});

// ---------------------------------------------------------------------------
// Presence / session control (validated again on the realtime server)
// ---------------------------------------------------------------------------

export const presencePatchSchema = z.object({
  cursor: z
    .object({
      x: z.number().finite(),
      y: z.number().finite(),
      tool: z.string().max(32),
      pressed: z.boolean().optional(),
    })
    .nullable()
    .optional(),
  viewport: viewportSchema.nullable().optional(),
  selection: z.array(z.string().max(64)).max(200).optional(),
  editing: z.string().max(64).nullable().optional(),
  media: z
    .object({
      audio: z.boolean().optional(),
      video: z.boolean().optional(),
      screen: z.boolean().optional(),
      speaking: z.boolean().optional(),
      handRaised: z.boolean().optional(),
    })
    .optional(),
  focusedApp: z
    .object({
      kind: z.enum(['playground', 'document', 'spreadsheet', 'presentation', 'code']),
      id: z.string().max(64),
    })
    .nullable()
    .optional(),
});

export const chatMessageSchema = z.object({
  body: z.string().trim().min(1).max(2000),
  toUserId: idSchema.nullable().optional(),
});

export const mediaRequestSchema = z.object({
  userId: idSchema,
  kind: z.enum(['audio', 'video']),
  reason: shortTextSchema.optional(),
});

export const updateMemberColorSchema = z.object({ color: hexColorSchema });

export const playgroundRoleUpdateSchema = z.object({ role: playgroundRoleSchema });

// ---------------------------------------------------------------------------
// Third-party integrations
// ---------------------------------------------------------------------------

/**
 * A provider id, e.g. `google`, `microsoft`, `figma`.
 *
 * Deliberately a permissive slug rather than a literal union: providers are
 * registered in `@playground/integrations`, and `shared` must not depend on it.
 * The service validates the id against the registry before anything happens,
 * so an unknown value is refused there rather than here.
 */
export const integrationProviderSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z][a-z0-9_]{1,39}$/, 'Unknown integration');

export const createExternalResourceSchema = z.object({
  playgroundId: idSchema,
  provider: integrationProviderSchema,
  resourceType: z
    .enum([
      'document',
      'spreadsheet',
      'presentation',
      'folder',
      'design',
      'file',
    ])
    .default('document'),
  name: z.string().trim().min(1).max(200).default('Untitled'),
  parentId: z.string().trim().max(400).nullable().optional(),
});

export const attachLinkSchema = z.object({
  playgroundId: idSchema,
  // Length-capped before any parsing: a multi-megabyte "URL" is a denial of
  // service dressed up as user input.
  url: z.string().trim().min(1).max(2000),
  title: z.string().trim().max(200).nullable().optional(),
});

export const attachExistingResourceSchema = z.object({
  playgroundId: idSchema,
  provider: integrationProviderSchema,
  externalId: z.string().trim().min(1).max(400),
});

export const browseProviderSchema = z.object({
  workspaceId: idSchema,
  provider: integrationProviderSchema,
  query: z.string().trim().max(200).optional(),
  parentId: z.string().trim().max(400).nullable().optional(),
  pageToken: z.string().trim().max(2000).nullable().optional(),
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
});

export const resourceIdSchema = z.object({ resourceId: idSchema });

export const removeResourceSchema = z.object({
  resourceId: idSchema,
  /** Must be explicitly true to delete the upstream document; absent means detach. */
  deleteUpstream: z.boolean().optional(),
});

export const disconnectIntegrationSchema = z.object({ connectionId: idSchema });

export const integrationPolicySchema = z.object({
  workspaceId: idSchema,
  provider: integrationProviderSchema,
  enabled: z.boolean(),
  note: z.string().trim().max(300).nullable().optional(),
});
