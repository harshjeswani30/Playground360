import {
  AppError,
  resolvePlaygroundAccess,
  resolveWorkspaceAccess,
  type PlaygroundAccess,
  type WorkspaceAccess,
} from '@playground/shared';
import { supabase, type Db } from './supabase.js';

/**
 * Authorisation resolution against the database.
 *
 * These are the ONLY functions the application should use to decide what a
 * caller may do. They always start from the caller's session user id and read
 * the membership rows themselves — a client-supplied role, workspace id or
 * organization id is never trusted (§48).
 *
 * The pure capability maths lives in `@playground/shared`; this module is
 * strictly the database half so that web, realtime and worker all reach the
 * same verdict.
 *
 * Backed by supabase-js. Reads use the shared server client (secret key), which
 * bypasses RLS — authorization is decided here in code, then enforced, never
 * delegated to Postgres policies. RLS on the tables is the deny-all backstop so
 * a leaked publishable key can reach nothing (§48).
 */

export interface ResolveOptions {
  /**
   * Accepted for signature compatibility with the callers that still thread a
   * transaction handle. Authorization is read-only, so it runs on the shared
   * client regardless; the field is ignored.
   */
  db?: Db;
  /** Treat the caller as holding the presenter baton (realtime supplies this). */
  isPresenter?: boolean;
}

/** Rethrows a PostgREST error as a 500-safe AppError, hiding the raw driver text. */
function dbError(context: string, error: { message?: string } | null): never {
  throw AppError.internal(`${context} failed`, {
    internal: error?.message ?? 'unknown supabase error',
  });
}

// ---------------------------------------------------------------------------
// Workspace
// ---------------------------------------------------------------------------

export async function getWorkspaceAccess(
  userId: string,
  workspaceId: string,
  _options: ResolveOptions = {},
): Promise<WorkspaceAccess> {
  const { data: workspace, error } = await supabase
    .from('workspaces')
    .select('id, organizationId')
    .eq('id', workspaceId)
    .is('deletedAt', null)
    .maybeSingle();

  if (error) dbError('Workspace lookup', error);
  if (!workspace) throw AppError.notFound('That workspace could not be found.');

  const { data: membership, error: memberError } = await supabase
    .from('workspace_members')
    .select('role, suspendedAt')
    .eq('workspaceId', workspaceId)
    .eq('userId', userId)
    .maybeSingle();

  if (memberError) dbError('Workspace membership lookup', memberError);

  return resolveWorkspaceAccess({
    userId,
    workspaceId: workspace.id as string,
    organizationId: workspace.organizationId as string,
    role: (membership?.role as WorkspaceAccess['role']) ?? null,
    suspended: Boolean(membership?.suspendedAt),
  });
}

/** Throws 404 (not 403) for non-members so workspace existence stays private. */
export async function requireWorkspaceAccess(
  userId: string,
  workspaceId: string,
  options: ResolveOptions = {},
): Promise<WorkspaceAccess> {
  const access = await getWorkspaceAccess(userId, workspaceId, options);
  if (!access.isMember) throw AppError.notFound('That workspace could not be found.');
  return access;
}

// ---------------------------------------------------------------------------
// Playground
// ---------------------------------------------------------------------------

export interface PlaygroundContext {
  access: PlaygroundAccess;
  playground: {
    id: string;
    name: string;
    organizationId: string;
    workspaceId: string;
    ownerId: string;
    kind: string;
    visibility: string;
    editingMode: string;
    settings: unknown;
    aiSupervisionEnabled: boolean;
    presenterId: string | null;
    archivedAt: Date | null;
  };
}

export async function getPlaygroundAccess(
  userId: string,
  playgroundId: string,
  options: ResolveOptions = {},
): Promise<PlaygroundContext> {
  const { data: playground, error } = await supabase
    .from('playgrounds')
    .select(
      'id, name, organizationId, workspaceId, ownerId, kind, visibility, editingMode, settings, aiSupervisionEnabled, presenterId, archivedAt',
    )
    .eq('id', playgroundId)
    .is('deletedAt', null)
    .maybeSingle();

  if (error) dbError('Playground lookup', error);
  if (!playground) throw AppError.notFound('That playground could not be found.');

  // Explicit membership in this playground.
  const { data: playgroundMembership, error: pmErr } = await supabase
    .from('playground_members')
    .select('role, suspendedAt')
    .eq('playgroundId', playgroundId)
    .eq('userId', userId)
    .maybeSingle();
  if (pmErr) dbError('Playground membership lookup', pmErr);

  // Workspace settings (for the admin-escalation flag) and the caller's
  // workspace membership (for the implicit WORKSPACE-visibility seat).
  const { data: workspace, error: wsErr } = await supabase
    .from('workspaces')
    .select('settings')
    .eq('id', playground.workspaceId as string)
    .maybeSingle();
  if (wsErr) dbError('Workspace settings lookup', wsErr);

  const { data: workspaceMembership, error: wmErr } = await supabase
    .from('workspace_members')
    .select('role, suspendedAt')
    .eq('workspaceId', playground.workspaceId as string)
    .eq('userId', userId)
    .maybeSingle();
  if (wmErr) dbError('Workspace membership lookup', wmErr);

  const workspaceSettings = (workspace?.settings ?? {}) as Record<string, unknown>;
  const adminsCanManagePlaygrounds = workspaceSettings.adminsCanManagePlaygrounds !== false;

  // A WORKSPACE-visible playground grants an implicit VIEWER-or-better seat to
  // workspace members who have no explicit membership row.
  let membershipRole = playgroundMembership?.suspendedAt
    ? null
    : ((playgroundMembership?.role as PlaygroundAccess['membershipRole']) ?? null);

  if (
    !membershipRole &&
    playground.visibility === 'WORKSPACE' &&
    workspaceMembership &&
    !workspaceMembership.suspendedAt
  ) {
    const settings = (playground.settings ?? {}) as Record<string, unknown>;
    const defaultRole = settings.defaultRole;
    membershipRole =
      defaultRole === 'CO_HOST' || defaultRole === 'EDITOR' || defaultRole === 'VIEWER'
        ? (defaultRole as PlaygroundAccess['membershipRole'])
        : 'PARTICIPANT';
  }

  const access = resolvePlaygroundAccess({
    userId,
    playgroundId: playground.id as string,
    workspaceId: playground.workspaceId as string,
    organizationId: playground.organizationId as string,
    membershipRole,
    workspaceRole: workspaceMembership?.suspendedAt
      ? null
      : ((workspaceMembership?.role as PlaygroundAccess['workspaceRole']) ?? null),
    adminsCanManagePlaygrounds,
    isPresenter: options.isPresenter ?? playground.presenterId === userId,
    editingMode: playground.editingMode as PlaygroundAccess['editingMode'],
    suspended: Boolean(playgroundMembership?.suspendedAt),
    archived: playground.archivedAt !== null,
  });

  return {
    access,
    playground: {
      id: playground.id as string,
      name: playground.name as string,
      organizationId: playground.organizationId as string,
      workspaceId: playground.workspaceId as string,
      ownerId: playground.ownerId as string,
      kind: playground.kind as string,
      visibility: playground.visibility as string,
      editingMode: playground.editingMode as string,
      settings: playground.settings,
      aiSupervisionEnabled: Boolean(playground.aiSupervisionEnabled),
      presenterId: (playground.presenterId as string | null) ?? null,
      archivedAt: playground.archivedAt ? new Date(playground.archivedAt as string) : null,
    },
  };
}

export async function requirePlaygroundAccess(
  userId: string,
  playgroundId: string,
  options: ResolveOptions = {},
): Promise<PlaygroundContext> {
  const context = await getPlaygroundAccess(userId, playgroundId, options);
  if (!context.access.isMember) {
    // Private-by-default (§7): a non-member must not be able to tell the
    // difference between "no access" and "does not exist".
    throw AppError.notFound('That playground could not be found.');
  }
  return context;
}

// ---------------------------------------------------------------------------
// Resolving a playground from a nested entity
// ---------------------------------------------------------------------------

export type AppEntityKind = 'document' | 'spreadsheet' | 'presentation' | 'code' | 'code_file';

const APP_TABLE: Record<Exclude<AppEntityKind, 'code_file'>, string> = {
  document: 'documents',
  spreadsheet: 'spreadsheets',
  presentation: 'presentations',
  code: 'code_projects',
};

/**
 * Maps an embedded application id back to its playground, then resolves access.
 *
 * Used by both the app routes and the realtime server: a document room must
 * inherit the playground's permissions rather than carry its own ACL.
 */
export async function requireAppAccess(
  userId: string,
  kind: AppEntityKind,
  entityId: string,
  options: ResolveOptions = {},
): Promise<PlaygroundContext & { playgroundId: string }> {
  let playgroundId: string | null = null;

  if (kind === 'code_file') {
    const { data: file, error } = await supabase
      .from('code_files')
      .select('projectId')
      .eq('id', entityId)
      .is('deletedAt', null)
      .maybeSingle();
    if (error) dbError('Code file lookup', error);

    if (file?.projectId) {
      const { data: project, error: projErr } = await supabase
        .from('code_projects')
        .select('playgroundId')
        .eq('id', file.projectId as string)
        .is('deletedAt', null)
        .maybeSingle();
      if (projErr) dbError('Code project lookup', projErr);
      playgroundId = (project?.playgroundId as string | null) ?? null;
    }
  } else {
    const { data: row, error } = await supabase
      .from(APP_TABLE[kind])
      .select('playgroundId')
      .eq('id', entityId)
      .is('deletedAt', null)
      .maybeSingle();
    if (error) dbError(`${kind} lookup`, error);
    playgroundId = (row?.playgroundId as string | null) ?? null;
  }

  if (!playgroundId) throw AppError.notFound();

  const context = await requirePlaygroundAccess(userId, playgroundId, options);
  return { ...context, playgroundId };
}

// ---------------------------------------------------------------------------
// File access
// ---------------------------------------------------------------------------

/**
 * Resolves access to a stored file.
 *
 * Files are always reached through their playground (or, for workspace-level
 * assets, their workspace) so a signed URL can never be minted for a file the
 * caller cannot see (§47).
 */
export async function requireFileAccess(
  userId: string,
  fileId: string,
  options: ResolveOptions = {},
): Promise<{
  file: {
    id: string;
    name: string;
    mimeType: string;
    sizeBytes: number;
    storageKey: string;
    status: string;
    organizationId: string;
    workspaceId: string;
    playgroundId: string | null;
    uploadedById: string;
  };
  access: PlaygroundAccess | WorkspaceAccess;
}> {
  const { data: file, error } = await supabase
    .from('files')
    .select(
      'id, name, mimeType, sizeBytes, storageKey, status, organizationId, workspaceId, playgroundId, uploadedById',
    )
    .eq('id', fileId)
    .is('deletedAt', null)
    .maybeSingle();

  if (error) dbError('File lookup', error);
  if (!file) throw AppError.notFound('That file could not be found.');

  const resolved = {
    id: file.id as string,
    name: file.name as string,
    mimeType: file.mimeType as string,
    sizeBytes: Number(file.sizeBytes),
    storageKey: file.storageKey as string,
    status: file.status as string,
    organizationId: file.organizationId as string,
    workspaceId: file.workspaceId as string,
    playgroundId: (file.playgroundId as string | null) ?? null,
    uploadedById: file.uploadedById as string,
  };

  if (resolved.playgroundId) {
    const { access } = await requirePlaygroundAccess(userId, resolved.playgroundId, options);
    return { file: resolved, access };
  }

  const access = await requireWorkspaceAccess(userId, resolved.workspaceId, options);
  return { file: resolved, access };
}
