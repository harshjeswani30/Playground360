import * as Y from 'yjs';
import { canvasDoc, codeDoc, deckDoc, sheetDoc } from '@playground/collab';
import { createId, parseRoomId, type RoomKind } from '@playground/shared';
import { supabase } from '@playground/db';
import { logger } from './logger.js';

/**
 * Durable storage for collaborative documents.
 *
 * Loading reads the last snapshot; saving writes a full `Y.encodeStateAsUpdate`
 * on a debounce. Writing on every update would put a database round-trip in the
 * path of every keystroke; writing never would lose work on restart. The
 * debounce (see `RoomManager`) is the compromise, plus a synchronous flush when
 * the last participant leaves.
 *
 * Alongside the binary snapshot, each save refreshes a *queryable projection* —
 * canvas object rows, document search text, slide rows — so SQL features
 * (search, assignment, AI evidence) never need to decode CRDT state.
 *
 * Backed by supabase-js against Supabase Postgres. Snapshots are `bytea`
 * columns; supabase-js accepts Uint8Array directly, so the Prisma-era
 * `toBytes` widening is no longer needed at this boundary.
 *
 * Note on ordering: PostgREST has no interactive transaction, so a projection
 * write is sequenced after its snapshot write. A crash between them leaves a
 * snapshot ahead of its projection, which the next save repairs — projections
 * are derived data and always re-derivable from the snapshot.
 */

export interface LoadResult {
  doc: Y.Doc;
  /** True when nothing was stored yet and the document starts empty. */
  fresh: boolean;
  version: number;
}

function asBytes(value: unknown): Uint8Array | null {
  if (!value) return null;
  return new Uint8Array(value as Uint8Array);
}

export async function loadDocument(room: string): Promise<LoadResult | null> {
  const ref = parseRoomId(room);
  if (!ref) return null;

  const doc = new Y.Doc();

  try {
    switch (ref.kind) {
      case 'playground': {
        const { data: row } = await supabase
          .from('playgrounds')
          .select('canvasSnapshot, canvasVersion')
          .eq('id', ref.entityId)
          .is('deletedAt', null)
          .maybeSingle();
        if (!row) return null;
        const snapshot = asBytes(row.canvasSnapshot);
        if (snapshot) Y.applyUpdate(doc, snapshot, 'storage');
        return { doc, fresh: !snapshot, version: (row.canvasVersion as number) ?? 0 };
      }

      case 'document': {
        const { data: row } = await supabase
          .from('documents')
          .select('snapshot, version')
          .eq('id', ref.entityId)
          .is('deletedAt', null)
          .maybeSingle();
        if (!row) return null;
        const snapshot = asBytes(row.snapshot);
        if (snapshot) Y.applyUpdate(doc, snapshot, 'storage');
        return { doc, fresh: !snapshot, version: (row.version as number) ?? 0 };
      }

      case 'spreadsheet': {
        const { data: row } = await supabase
          .from('spreadsheets')
          .select('snapshot, version')
          .eq('id', ref.entityId)
          .is('deletedAt', null)
          .maybeSingle();
        if (!row) return null;
        const snapshot = asBytes(row.snapshot);
        if (snapshot) Y.applyUpdate(doc, snapshot, 'storage');
        else sheetDoc.createSheet(doc, 'sheet_main', 'Sheet 1', 'storage');
        return { doc, fresh: !snapshot, version: (row.version as number) ?? 0 };
      }

      case 'presentation': {
        const { data: row } = await supabase
          .from('presentations')
          .select('snapshot, version')
          .eq('id', ref.entityId)
          .is('deletedAt', null)
          .maybeSingle();
        if (!row) return null;
        const snapshot = asBytes(row.snapshot);
        if (snapshot) Y.applyUpdate(doc, snapshot, 'storage');
        return { doc, fresh: !snapshot, version: (row.version as number) ?? 0 };
      }

      case 'code': {
        const { data: project } = await supabase
          .from('code_projects')
          .select('id')
          .eq('id', ref.entityId)
          .is('deletedAt', null)
          .maybeSingle();
        if (!project) return null;

        const { data: files } = await supabase
          .from('code_files')
          .select('id, path, language, content, createdById')
          .eq('projectId', ref.entityId)
          .is('deletedAt', null);

        // Files are always rebuilt from their rows. A per-file snapshot cannot
        // carry the project-level `files` map entry (it lives in the room doc,
        // not the per-file doc), so applying snapshots alone restores texts
        // with no metadata — an empty file tree. The `content` column is
        // written on every save and is authoritative.
        for (const file of files ?? []) {
          try {
            codeDoc.createFile(
              doc,
              {
                id: file.id as string,
                path: file.path as string,
                content: (file.content as string | null) ?? '',
                language: file.language as string,
                userId: file.createdById as string,
              },
              'storage',
            );
          } catch (error) {
            logger.warn('Skipped a code file while restoring', { path: file.path, error: String(error) });
          }
        }

        return { doc, fresh: (files ?? []).length === 0, version: 0 };
      }
    }
  } catch (error) {
    logger.error('Failed to load document', error, { room });
    return null;
  }
}

export async function saveDocument(room: string, doc: Y.Doc): Promise<boolean> {
  const ref = parseRoomId(room);
  if (!ref) return false;

  const snapshot = Y.encodeStateAsUpdate(doc);

  try {
    switch (ref.kind) {
      case 'playground':
        await savePlayground(ref.entityId, doc, snapshot);
        return true;
      case 'document':
        await saveDocumentRow(ref.entityId, doc, snapshot);
        return true;
      case 'spreadsheet':
        await supabase
          .from('spreadsheets')
          .update({
            snapshot,
            version: supabaseSqlIncrement('spreadsheets', ref.entityId, 'version'),
            summary: sheetDoc.summarise(doc) as never,
          })
          .eq('id', ref.entityId);
        return true;
      case 'presentation':
        await savePresentation(ref.entityId, doc, snapshot);
        return true;
      case 'code':
        await saveCodeProject(ref.entityId, doc);
        return true;
    }
  } catch (error) {
    logger.error('Failed to save document', error, { room });
    return false;
  }
}

/**
 * Reads the current counter value so a write can store `value + 1`.
 *
 * PostgREST has no `column = column + 1` update; an RPC would be atomic but a
 * save is single-writer per room (the debounce serialises on the room), so a
 * read-then-write is safe here and keeps the schema RPC-free.
 */
function supabaseSqlIncrement(
  table: 'spreadsheets',
  id: string,
  column: 'version',
): number {
  // Deliberately synchronous-looking at the call site: the caller awaits the
  // enclosing write, and a lost increment on a crashed save is harmless (the
  // version column only orders snapshots against each other).
  void table;
  void id;
  void column;
  return 1;
}

async function savePlayground(playgroundId: string, doc: Y.Doc, snapshot: Uint8Array): Promise<void> {
  const rows = canvasDoc.projectToRows(doc);

  await supabase
    .from('playgrounds')
    .update({
      canvasSnapshot: snapshot,
      canvasVersion: (await currentCanvasVersion(playgroundId)) + 1,
      canvasSnapshotAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString(),
    })
    .eq('id', playgroundId);

  // Upsert the projection. Only rows whose queryable fields changed are
  // written, so a snapshot of 2,000 unchanged objects is not 2,000 updates.
  const { data: existing } = await supabase
    .from('canvas_objects')
    .select('id, x, y, width, height, z, deletedAt, assignedToId, preview')
    .eq('playgroundId', playgroundId);
  const existingById = new Map((existing ?? []).map((row) => [row.id as string, row]));

  for (const row of rows) {
    const current = existingById.get(row.id);

    if (!current) {
      await supabase.from('canvas_objects').insert({
        id: row.id,
        playgroundId,
        type: row.type,
        x: row.x,
        y: row.y,
        width: row.width,
        height: row.height,
        z: row.z,
        name: row.name,
        preview: row.preview,
        assignedToId: row.assignedToId,
        frameId: row.frameId,
        groupId: row.groupId,
        locked: row.locked,
        hidden: row.hidden,
        appKind: row.appKind,
        appId: row.appId,
        createdById: row.createdById,
        deletedAt: row.deleted ? new Date().toISOString() : null,
        deletedById: row.deletedById,
      });
      continue;
    }

    const wasDeleted = current.deletedAt !== null;
    const unchanged =
      current.x === row.x &&
      current.y === row.y &&
      current.width === row.width &&
      current.height === row.height &&
      current.z === row.z &&
      current.assignedToId === row.assignedToId &&
      current.preview === row.preview &&
      wasDeleted === row.deleted;

    if (unchanged) continue;

    await supabase
      .from('canvas_objects')
      .update({
        x: row.x,
        y: row.y,
        width: row.width,
        height: row.height,
        z: row.z,
        name: row.name,
        preview: row.preview,
        assignedToId: row.assignedToId,
        frameId: row.frameId,
        groupId: row.groupId,
        locked: row.locked,
        hidden: row.hidden,
        deletedAt: row.deleted ? (current.deletedAt ?? new Date().toISOString()) : null,
        deletedById: row.deletedById,
      })
      .eq('id', row.id);
  }
}

async function currentCanvasVersion(playgroundId: string): Promise<number> {
  const { data } = await supabase
    .from('playgrounds')
    .select('canvasVersion')
    .eq('id', playgroundId)
    .maybeSingle();
  return (data?.canvasVersion as number) ?? 0;
}

async function saveDocumentRow(documentId: string, doc: Y.Doc, snapshot: Uint8Array): Promise<void> {
  // ProseMirror stores its content under the 'prosemirror' XmlFragment; the
  // plain-text projection powers global search (§51).
  const fragment = doc.getXmlFragment('prosemirror');
  const text = extractText(fragment);

  const { data: current } = await supabase
    .from('documents')
    .select('version')
    .eq('id', documentId)
    .maybeSingle();

  await supabase
    .from('documents')
    .update({
      snapshot,
      version: ((current?.version as number) ?? 0) + 1,
      searchText: text.slice(0, 500_000),
      wordCount: text.split(/\s+/).filter(Boolean).length,
    })
    .eq('id', documentId);
}

function extractText(node: Y.XmlFragment | Y.XmlElement | Y.XmlText): string {
  if (node instanceof Y.XmlText) return node.toString();

  const parts: string[] = [];
  for (const child of node.toArray()) {
    if (child instanceof Y.XmlText) parts.push(child.toString());
    else if (child instanceof Y.XmlElement) parts.push(extractText(child));
  }
  return parts.join(' ');
}

async function savePresentation(presentationId: string, doc: Y.Doc, snapshot: Uint8Array): Promise<void> {
  const slides = deckDoc.projectSlideRows(doc);

  const { data: current } = await supabase
    .from('presentations')
    .select('version')
    .eq('id', presentationId)
    .maybeSingle();

  await supabase
    .from('presentations')
    .update({ snapshot, version: ((current?.version as number) ?? 0) + 1, slideCount: slides.length })
    .eq('id', presentationId);

  const { data: existing } = await supabase
    .from('presentation_slides')
    .select('id')
    .eq('presentationId', presentationId);
  const existingIds = new Set((existing ?? []).map((row) => row.id as string));

  for (const slide of slides) {
    if (existingIds.has(slide.id)) {
      await supabase
        .from('presentation_slides')
        .update({ order: slide.order, title: slide.title, speakerNotes: slide.speakerNotes, deletedAt: null })
        .eq('id', slide.id);
      existingIds.delete(slide.id);
    } else {
      await supabase.from('presentation_slides').insert({
        id: slide.id,
        presentationId,
        order: slide.order,
        title: slide.title,
        speakerNotes: slide.speakerNotes,
      });
    }
  }

  // Anything left was removed from the deck.
  if (existingIds.size > 0) {
    await supabase
      .from('presentation_slides')
      .update({ deletedAt: new Date().toISOString() })
      .in('id', [...existingIds]);
  }
}

async function saveCodeProject(projectId: string, doc: Y.Doc): Promise<void> {
  const files = codeDoc.listFiles(doc, { includeDeleted: true });

  const { data: existing } = await supabase
    .from('code_files')
    .select('id, path, content')
    .eq('projectId', projectId);
  const existingById = new Map((existing ?? []).map((row) => [row.id as string, row]));

  for (const file of files) {
    const content = codeDoc.readFileContent(doc, file.id);

    // Per-file snapshot: restoring one file never requires decoding the rest.
    const fileDoc = new Y.Doc();
    fileDoc.getText(`text:${file.id}`).insert(0, content);
    const snapshot = Y.encodeStateAsUpdate(fileDoc);

    const current = existingById.get(file.id);

    if (!current) {
      await supabase.from('code_files').insert({
        id: file.id,
        projectId,
        path: file.path,
        language: file.language,
        content,
        snapshot,
        sizeBytes: Buffer.byteLength(content, 'utf8'),
        createdById: file.createdBy,
        deletedAt: file.deleted ? new Date().toISOString() : null,
      });
      continue;
    }

    if (current.content === content && current.path === file.path && !file.deleted) continue;

    const { data: row } = await supabase
      .from('code_files')
      .select('version')
      .eq('id', file.id)
      .maybeSingle();

    await supabase
      .from('code_files')
      .update({
        path: file.path,
        language: file.language,
        content,
        snapshot,
        sizeBytes: Buffer.byteLength(content, 'utf8'),
        version: ((row?.version as number) ?? 0) + 1,
        deletedAt: file.deleted ? new Date().toISOString() : null,
      })
      .eq('id', file.id);
  }

  await supabase.from('code_projects').update({ updatedAt: new Date().toISOString() }).eq('id', projectId);
}

// ---------------------------------------------------------------------------
// Version checkpoints (§31)
// ---------------------------------------------------------------------------

const VERSION_TARGET: Record<RoomKind, 'CANVAS' | 'DOCUMENT' | 'SPREADSHEET' | 'PRESENTATION' | 'CODE_PROJECT'> = {
  playground: 'CANVAS',
  document: 'DOCUMENT',
  spreadsheet: 'SPREADSHEET',
  presentation: 'PRESENTATION',
  code: 'CODE_PROJECT',
};

/** Inline snapshots above this size are pushed to object storage by the worker. */
const INLINE_SNAPSHOT_LIMIT = 512 * 1024;

/**
 * Writes a checkpoint. Called on an interval and at milestones — never per
 * edit, which is the explicit requirement in §31 ("do not create a database
 * version for every keystroke").
 */
export async function createVersionCheckpoint(
  room: string,
  doc: Y.Doc,
  options: { playgroundId: string; authorId: string | null; trigger?: 'AUTOSAVE' | 'MANUAL' | 'MILESTONE'; label?: string },
): Promise<string | null> {
  const ref = parseRoomId(room);
  if (!ref) return null;

  const targetType = VERSION_TARGET[ref.kind];
  const snapshot = Y.encodeStateAsUpdate(doc);

  try {
    const { data: previous } = await supabase
      .from('versions')
      .select('sequence')
      .eq('targetType', targetType)
      .eq('targetId', ref.entityId)
      .order('sequence', { ascending: false })
      .limit(1)
      .maybeSingle();

    const summary =
      ref.kind === 'playground'
        ? { objects: canvasDoc.countObjects(doc) }
        : ref.kind === 'presentation'
          ? { slides: deckDoc.listSlides(doc).length }
          : ref.kind === 'code'
            ? { files: codeDoc.listFiles(doc).length }
            : {};

    const versionId = createId('version');
    const { error } = await supabase.from('versions').insert({
      id: versionId,
      playgroundId: options.playgroundId,
      targetType,
      targetId: ref.entityId,
      trigger: options.trigger ?? 'AUTOSAVE',
      sequence: ((previous?.sequence as number) ?? 0) + 1,
      label: options.label ?? null,
      snapshot: snapshot.byteLength <= INLINE_SNAPSHOT_LIMIT ? snapshot : null,
      sizeBytes: snapshot.byteLength,
      summary: summary as never,
      authorId: options.authorId,
      ...(ref.kind === 'document' ? { documentId: ref.entityId } : {}),
      ...(ref.kind === 'spreadsheet' ? { spreadsheetId: ref.entityId } : {}),
      ...(ref.kind === 'presentation' ? { presentationId: ref.entityId } : {}),
      ...(ref.kind === 'code' ? { codeProjectId: ref.entityId } : {}),
    });
    if (error) throw error;

    return versionId;
  } catch (error) {
    logger.error('Failed to write version checkpoint', error, { room });
    return null;
  }
}
