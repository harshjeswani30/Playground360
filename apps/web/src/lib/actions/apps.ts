'use server';

import { headers } from 'next/headers';
import * as Y from 'yjs';
import {
  AppError,
  createAppSchema,
  createId,
  type ActivityEventType,
} from '@playground/shared';
import { sheetDoc, codeDoc, deckDoc } from '@playground/collab';
import { requirePlaygroundAccess, supabase } from '@playground/db';
import { requireUserId } from '@/lib/auth';
import { emitActivity } from '@/lib/activity';
import { enforceRateLimit } from '@/lib/rate-limit';
import { runAction, type ActionResult } from '@/lib/api';

/**
 * Embedded-application actions.
 *
 * Creating an app writes its row plus a seeded initial CRDT snapshot, so the
 * document opens with sensible starting content (a first sheet, a title slide,
 * a starter file) rather than an empty room. The realtime server takes over
 * live editing from there.
 */

const CAP: Record<'document' | 'spreadsheet' | 'presentation' | 'code', string> = {
  document: 'document:create',
  spreadsheet: 'spreadsheet:create',
  presentation: 'presentation:create',
  code: 'code:create',
};

const EVENT: Record<string, ActivityEventType> = {
  document: 'DOCUMENT_CREATED',
  spreadsheet: 'SHEET_CREATED',
  presentation: 'SLIDE_CREATED',
  code: 'CODE_PROJECT_CREATED',
};

export async function createAppAction(
  playgroundId: string,
  kind: 'document' | 'spreadsheet' | 'presentation' | 'code',
  options: { title?: string; template?: string } = {},
): Promise<ActionResult<{ appId: string; title: string; kind: string }>> {
  return runAction(async () => {
    const userId = await requireUserId();
    await enforceRateLimit('create', userId);

    const parsed = createAppSchema.parse({
      playgroundId,
      kind,
      title: options.title ?? defaultTitle(kind),
      template: options.template,
    });

    const { access, playground } = await requirePlaygroundAccess(userId, playgroundId);

    if (!access.capabilities.has(CAP[kind] as never)) {
      throw AppError.forbidden(`You cannot create a ${kind} in this playground.`);
    }

    const settings = (playground.settings ?? {}) as { allowParticipantApps?: boolean };
    if (
      settings.allowParticipantApps === false &&
      access.role !== 'HOST' &&
      access.role !== 'CO_HOST' &&
      access.role !== 'EDITOR'
    ) {
      throw AppError.forbidden('The host has turned off creating apps for participants here.');
    }

    const appId = await createEntity(kind, {
      playgroundId,
      userId,
      title: parsed.title,
      template: parsed.template ?? 'blank',
    });

    const headerList = await headers();
    await emitActivity({
      type: EVENT[kind]!,
      organizationId: access.organizationId,
      workspaceId: access.workspaceId,
      playgroundId,
      actor: await actorOf(userId),
      target: { type: kind === 'code' ? 'code_project' : kind, id: appId, label: parsed.title },
      request: { userAgent: headerList.get('user-agent') },
    }).catch(() => undefined);

    return { appId, title: parsed.title, kind };
  });
}

async function createEntity(
  kind: 'document' | 'spreadsheet' | 'presentation' | 'code',
  input: { playgroundId: string; userId: string; title: string; template: string },
): Promise<string> {
  switch (kind) {
    case 'document': {
      const id = createId('document');
      await supabase.from('documents').insert({
        id,
        playgroundId: input.playgroundId,
        title: input.title,
        createdById: input.userId,
      });
      return id;
    }

    case 'spreadsheet': {
      const id = createId('spreadsheet');
      const doc = new Y.Doc();
      sheetDoc.createSheet(doc, 'sheet_main', 'Sheet 1', 'seed');
      await supabase.from('spreadsheets').insert({
        id,
        playgroundId: input.playgroundId,
        title: input.title,
        createdById: input.userId,
        snapshot: Y.encodeStateAsUpdate(doc),
        summary: sheetDoc.summarise(doc) as never,
      });
      return id;
    }

    case 'presentation': {
      const id = createId('presentation');
      const doc = new Y.Doc();
      let element = 0;
      deckDoc.createSlide(doc, {
        id: createId('slide'),
        layout: 'title',
        title: input.title,
        userId: input.userId,
        makeElementId: () => `el_${element++}`,
      });
      await supabase.from('presentations').insert({
        id,
        playgroundId: input.playgroundId,
        title: input.title,
        createdById: input.userId,
        snapshot: Y.encodeStateAsUpdate(doc),
        slideCount: 1,
      });
      await supabase.from('presentation_slides').insert(
        deckDoc.projectSlideRows(doc).map((row) => ({
          id: row.id,
          presentationId: id,
          order: row.order,
          title: row.title,
          speakerNotes: row.speakerNotes,
        })),
      );
      return id;
    }

    case 'code': {
      const id = createId('codeProject');
      const doc = new Y.Doc();
      let fileCounter = 0;
      const template = codeDoc.applyTemplate(
        doc,
        input.template,
        () => createId('codeFile'),
        input.userId,
        'seed',
      );

      await supabase.from('code_projects').insert({
        id,
        playgroundId: input.playgroundId,
        title: input.title,
        template: input.template,
        language: template.language,
        entryPath: template.entryPath,
        createdById: input.userId,
      });

      // The nested Prisma `files: { create: [...] }` becomes a second insert.
      const starterFiles = codeDoc.listFiles(doc).map((file) => {
        void fileCounter;
        const content = codeDoc.readFileContent(doc, file.id);
        // No per-file snapshot: the room restores from `content`, and a
        // snapshot built from a separate doc cannot carry the files-map
        // entry anyway.
        return {
          id: file.id,
          projectId: id,
          path: file.path,
          language: file.language,
          content,
          sizeBytes: Buffer.byteLength(content, 'utf8'),
          createdById: input.userId,
        };
      });
      if (starterFiles.length > 0) {
        await supabase.from('code_files').insert(starterFiles);
      }
      return id;
    }
  }
}

export async function renameAppAction(
  kind: 'document' | 'spreadsheet' | 'presentation' | 'code',
  appId: string,
  title: string,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const trimmed = title.trim().slice(0, 200);
    if (!trimmed) throw AppError.badRequest('Give it a name.');

    const { requireAppAccess } = await import('@playground/db');
    const { access } = await requireAppAccess(userId, kind, appId);

    const writeCap = kind === 'code' ? 'code:update' : `${kind}:update`;
    if (!access.capabilities.has(writeCap as never)) {
      throw AppError.forbidden('You cannot rename this.');
    }

    const table =
      kind === 'document'
        ? 'documents'
        : kind === 'spreadsheet'
          ? 'spreadsheets'
          : kind === 'presentation'
            ? 'presentations'
            : 'code_projects';
    await supabase.from(table).update({ title: trimmed }).eq('id', appId);

    return null;
  });
}

function defaultTitle(kind: string): string {
  switch (kind) {
    case 'document':
      return 'Untitled document';
    case 'spreadsheet':
      return 'Untitled spreadsheet';
    case 'presentation':
      return 'Untitled presentation';
    case 'code':
      return 'Untitled workspace';
    default:
      return 'Untitled';
  }
}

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
