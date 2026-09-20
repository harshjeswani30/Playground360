'use server';

import { headers } from 'next/headers';
import {
  AppError,
  createId,
  requestUploadSchema,
  completeUploadSchema,
  createFolderSchema,
  renameFileSchema,
  type ActivityEvent,
} from '@playground/shared';
import {
  requirePlaygroundAccess,
  requireFileAccess,
  supabase,
} from '@playground/db';
import { requireUserId } from '@/lib/auth';
import { emitActivity } from '@/lib/activity';
import { enforceRateLimit } from '@/lib/rate-limit';
import { runAction, type ActionResult } from '@/lib/api';
import {
  deleteObject,
  isAllowedMimeType,
  maxUploadBytes,
  presignDownload,
  presignUpload,
  storageConfigured,
  storageKey,
  verifyUpload,
} from '@/lib/storage';

/**
 * File actions (§22, §23).
 *
 * The upload flow is two-step so the file's bytes never transit the app server:
 *   1. `requestUpload` — permission check, a PENDING row, and a presigned PUT
 *      URL scoped to that row's storage key.
 *   2. The browser PUTs directly to Supabase Storage (S3-compatible).
 *   3. `completeUpload` — HEADs the object to confirm size, flips the row to
 *      READY, and emits the activity event.
 *
 * A PENDING row that never completes is reaped by the retention job.
 */

export interface UploadTicket {
  fileId: string;
  uploadUrl: string;
  key: string;
  /** Where the browser should PUT: honoured by fetch with mode: 'cors'. */
  headers: Record<string, string>;
}

export async function requestUploadAction(
  input: unknown,
): Promise<ActionResult<UploadTicket>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const parsed = requestUploadSchema.parse(input);

    const { access } = await requirePlaygroundAccess(userId, parsed.playgroundId);
    if (!access.capabilities.has('file:upload')) {
      throw AppError.forbidden('You cannot upload files in this playground.');
    }

    const { data: pg } = await supabase
      .from('playgrounds')
      .select('settings')
      .eq('id', parsed.playgroundId)
      .maybeSingle();
    const settings = (pg?.settings ?? {}) as { allowParticipantUploads?: boolean };

    if (settings?.allowParticipantUploads === false && access.role !== 'HOST' && access.role !== 'CO_HOST') {
      throw AppError.forbidden('The host has turned off participant uploads here.');
    }

    await enforceRateLimit('upload', userId);

    if (!storageConfigured()) {
      throw AppError.dependencyUnavailable('File storage is not configured on this deployment.');
    }

    if (parsed.sizeBytes > maxUploadBytes()) {
      throw AppError.tooLarge(
        `That file is larger than the ${Math.round(maxUploadBytes() / 1024 / 1024)} MB limit.`,
      );
    }
    if (!isAllowedMimeType(parsed.mimeType)) {
      throw AppError.unsupportedMedia('That file type cannot be uploaded.');
    }

    const key = storageKey(access.organizationId, parsed.playgroundId, parsed.fileName);
    const fileId = createId('file');

    await supabase.from('files').insert({
      id: fileId,
      organizationId: access.organizationId,
      workspaceId: access.workspaceId,
      playgroundId: parsed.playgroundId,
      folderId: parsed.folderId ?? null,
      name: parsed.fileName,
      mimeType: parsed.mimeType,
      sizeBytes: parsed.sizeBytes,
      storageKey: key,
      status: 'PENDING',
      uploadedById: userId,
    });

    const uploadUrl = await presignUpload(key, parsed.mimeType);

    return {
      fileId,
      uploadUrl,
      key,
      headers: { 'content-type': parsed.mimeType },
    };
  });
}

export async function completeUploadAction(
  input: unknown,
): Promise<ActionResult<{ fileId: string }>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const parsed = completeUploadSchema.parse(input);

    const { data: file } = await supabase
      .from('files')
      .select(
        'id, status, storageKey, sizeBytes, mimeType, playgroundId, organizationId, workspaceId, name, uploadedById',
      )
      .eq('id', parsed.fileId)
      .maybeSingle();

    if (!file || file.uploadedById !== userId) throw AppError.notFound('That upload was not found.');

    // Idempotent: a retry after a successful complete is a no-op, not an error.
    if (file.status === 'READY') return { fileId: file.id as string };
    if (file.status !== 'PENDING') throw AppError.conflict('That upload can no longer be completed.');

    const verification = await verifyUpload(file.storageKey as string, {
      sizeBytes: Number(file.sizeBytes),
      mimeType: file.mimeType as string,
    });
    if (!verification.ok) {
      await supabase.from('files').update({ status: 'FAILED' }).eq('id', file.id as string);
      throw AppError.badRequest('The uploaded file did not arrive intact. Please try again.');
    }

    await supabase
      .from('files')
      .update({ status: 'READY', checksum: parsed.checksum ?? null })
      .eq('id', file.id as string);

    if (file.playgroundId) {
      const headerList = await headers();
      await emitActivity({
        type: 'FILE_UPLOADED',
        organizationId: file.organizationId as string,
        workspaceId: file.workspaceId as string,
        playgroundId: file.playgroundId as string,
        actor: await actorOf(userId),
        target: { type: 'file', id: file.id as string, label: file.name as string },
        metadata: { sizeBytes: Number(file.sizeBytes), mimeType: file.mimeType as string },
        request: { userAgent: headerList.get('user-agent') },
      }).catch(() => undefined);
    }

    return { fileId: file.id as string };
  });
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export async function listFilesAction(
  playgroundId: string,
): Promise<ActionResult<FileListItem[]>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const { access } = await requirePlaygroundAccess(userId, playgroundId);
    if (!access.capabilities.has('file:read')) throw AppError.forbidden();

    const { data: files } = await supabase
      .from('files')
      .select('id, name, mimeType, sizeBytes, status, createdAt, uploadedById')
      .eq('playgroundId', playgroundId)
      .is('deletedAt', null)
      .order('createdAt', { ascending: false })
      .limit(200);

    // Resolve uploader names in one read rather than per row.
    const uploaderIds = [...new Set((files ?? []).map((f) => f.uploadedById as string))];
    const { data: uploaders } = await supabase
      .from('users')
      .select('id, name')
      .in('id', uploaderIds.length > 0 ? uploaderIds : ['__none__']);
    const namesById = new Map((uploaders ?? []).map((u) => [u.id as string, u.name as string]));

    return (files ?? []).map((file) => ({
      id: file.id as string,
      name: file.name as string,
      mimeType: file.mimeType as string,
      sizeBytes: Number(file.sizeBytes),
      status: file.status as string,
      createdAt: new Date(file.createdAt as string).toISOString(),
      uploadedBy: namesById.get(file.uploadedById as string) ?? 'Someone',
    }));
  });
}

export interface FileListItem {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  status: string;
  createdAt: string;
  uploadedBy: string;
}

/** Mints a short-lived download URL after checking access through the playground. */
export async function getDownloadUrlAction(fileId: string): Promise<ActionResult<{ url: string }>> {
  return runAction(async () => {
    const userId = await requireUserId();
    await enforceRateLimit('read', userId);

    const { file, access } = await requireFileAccess(userId, fileId);
    void access;

    if (file.status !== 'READY') throw AppError.conflict('That file is not ready to download.');

    await emitActivity({
      type: 'FILE_DOWNLOADED',
      organizationId: file.organizationId,
      workspaceId: file.workspaceId,
      playgroundId: file.playgroundId,
      actor: await actorOf(userId),
      target: { type: 'file', id: file.id, label: file.name },
    }).catch(() => undefined);

    return { url: await presignDownload(file.storageKey) };
  });
}

/** Signed URL for embedding (canvas images, previews) — no FILE_DOWNLOADED event. */
export async function getEmbedUrlAction(fileId: string): Promise<ActionResult<{ url: string; mimeType: string }>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const { file } = await requireFileAccess(userId, fileId);
    if (file.status !== 'READY') throw AppError.conflict('That file is not available yet.');
    return { url: await presignDownload(file.storageKey, 3600), mimeType: file.mimeType };
  });
}

// ---------------------------------------------------------------------------
// Managing
// ---------------------------------------------------------------------------

export async function createFolderAction(input: unknown): Promise<ActionResult<{ folderId: string }>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const parsed = createFolderSchema.parse(input);

    const { access } = await requirePlaygroundAccess(userId, parsed.playgroundId);
    if (!access.capabilities.has('file:upload')) throw AppError.forbidden();

    const folderId = createId('folder');
    await supabase.from('folders').insert({
      id: folderId,
      playgroundId: parsed.playgroundId,
      parentId: parsed.parentId ?? null,
      name: parsed.name,
      createdById: userId,
    });

    await emitActivity({
      type: 'FOLDER_CREATED',
      organizationId: access.organizationId,
      workspaceId: access.workspaceId,
      playgroundId: parsed.playgroundId,
      actor: await actorOf(userId),
      target: { type: 'folder', id: folderId, label: parsed.name },
    }).catch(() => undefined);

    return { folderId };
  });
}

export async function renameFileAction(fileId: string, input: unknown): Promise<ActionResult<null>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const parsed = renameFileSchema.parse(input);

    const { file, access } = await requireFileAccess(userId, fileId);
    if (!access.capabilities.has('file:update')) throw AppError.forbidden('You cannot rename this file.');

    await supabase.from('files').update({ name: parsed.name }).eq('id', fileId);

    return null;
  });
}

export async function deleteFileAction(fileId: string): Promise<ActionResult<null>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const { file, access } = await requireFileAccess(userId, fileId);

    const canDelete = access.capabilities.has('file:delete');
    const isOwn = file.uploadedById === userId && access.capabilities.has('file:update');
    if (!canDelete && !isOwn) {
      throw AppError.forbidden('You cannot delete this file.');
    }

    // Soft delete the row; the object itself is removed by the retention job
    // once the restore window has passed — an accidental delete is recoverable.
    await supabase
      .from('files')
      .update({ deletedAt: new Date().toISOString() })
      .eq('id', fileId);

    await emitActivity({
      type: 'FILE_DELETED',
      organizationId: file.organizationId,
      workspaceId: file.workspaceId,
      playgroundId: file.playgroundId,
      actor: await actorOf(userId),
      target: { type: 'file', id: file.id, label: file.name },
    }).catch(() => undefined);

    return null;
  });
}

export async function restoreFileAction(fileId: string): Promise<ActionResult<null>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const { file, access } = await requireFileAccess(userId, fileId);
    if (!access.capabilities.has('file:restore')) throw AppError.forbidden('You cannot restore this file.');

    await supabase.from('files').update({ deletedAt: null }).eq('id', fileId);

    await emitActivity({
      type: 'FILE_RESTORED',
      organizationId: file.organizationId,
      workspaceId: file.workspaceId,
      playgroundId: file.playgroundId,
      actor: await actorOf(userId),
      target: { type: 'file', id: file.id, label: file.name },
    }).catch(() => undefined);

    return null;
  });
}

export type { ActivityEvent };

async function actorOf(userId: string) {
  const { data: user } = await supabase
    .from('users')
    .select('id, name, avatar_url, color')
    .eq('id', userId)
    .maybeSingle();
  return user
    ? {
        id: user.id as string,
        name: user.name as string,
        avatarUrl: (user.avatar_url as string | null) ?? null,
        color: user.color as string,
      }
    : { id: userId, name: 'Someone', avatarUrl: null, color: null };
}

void deleteObject;
