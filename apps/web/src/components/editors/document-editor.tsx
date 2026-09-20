'use client';

import { useEffect, useRef, useState } from 'react';
import * as Y from 'yjs';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import { Collaboration } from '@tiptap/extension-collaboration';
import { CollaborationCursor } from '@tiptap/extension-collaboration-cursor';
import type { RealtimeClient } from '@/lib/realtime/client';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness';
import {
  BoldIcon,
  ItalicIcon,
  LinkIcon,
  ListIcon,
  ListOrderedIcon,
  MinusIcon,
  QuoteIcon,
  RedoIcon,
  StrikethroughIcon,
  TableIcon,
  TaskIcon,
  UnderlineIcon,
  UndoIcon,
  cx,
} from '@/components/ui/icons';

/**
 * The collaborative document editor (§19).
 *
 * TipTap over the same Yjs document the realtime server syncs. History is
 * shared: undo reverts *this user's* last change, not a peer's — the
 * Collaboration extension replaces StarterKit's local history for exactly that
 * reason, so `undo` is passed false below.
 */

interface EditorUser {
  name: string;
  color: string;
}

export function DocumentEditor({
  doc,
  client,
  user,
  editable,
}: {
  doc: Y.Doc;
  client: RealtimeClient | null;
  user: EditorUser;
  editable: boolean;
}) {
  const awareness = useDocumentAwareness(client, doc);

  const editor = useEditor(
    {
      immediatelyRender: false,
      extensions: [
        StarterKit.configure({ history: false }),
        Underline,
        Image,
        Link.configure({ openOnClick: false, autolink: true }),
        Placeholder.configure({ placeholder: 'Start writing… everyone sees changes live.' }),
        TaskList,
        TaskItem.configure({ nested: true }),
        Table.configure({ resizable: false }),
        TableRow,
        TableCell,
        TableHeader,
        Collaboration.configure({
          document: doc,
          // Matches the fragment the realtime server persists and projects to
          // `documents.searchText`.
          field: 'prosemirror',
        }),
        ...(awareness
          ? [
              CollaborationCursor.configure({
                provider: { awareness } as never,
                user: { name: user.name, color: user.color },
              }),
            ]
          : []),
      ],
      editable,
      editorProps: {
        attributes: {
          class: 'prose-playground',
          'data-editor': 'document',
          spellcheck: 'true',
        },
      },
    },
    [doc, client, editable],
  );

  if (!editor) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-sm text-[var(--color-ink-faint)]">Loading document…</p>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {editable ? <DocumentToolbar editor={editor} /> : null}
      <div className="chrome-scroll min-h-0 flex-1 overflow-y-auto bg-[var(--color-paper)] px-6 py-8 sm:px-10">
        <div className="mx-auto max-w-3xl">
          <EditorContent editor={editor} />
        </div>
      </div>
    </div>
  );
}

function DocumentToolbar({ editor }: { editor: Editor }) {
  const btn = (active: boolean) =>
    cx('tool-button !text-[var(--color-ink-soft)] hover:bg-[var(--color-paper-sunken)]', active && '!bg-[var(--color-paper-sunken)] !text-[var(--color-accent)]');

  return (
    <div className="flex flex-wrap items-center gap-0.5 border-b border-[var(--color-paper-edge)] bg-[var(--color-paper-raised)] px-3 py-1.5">
      <button type="button" className={btn(editor.isActive('bold'))} onClick={() => editor.chain().focus().toggleBold().run()} aria-label="Bold" title="Bold">
        <BoldIcon size={15} />
      </button>
      <button type="button" className={btn(editor.isActive('italic'))} onClick={() => editor.chain().focus().toggleItalic().run()} aria-label="Italic" title="Italic">
        <ItalicIcon size={15} />
      </button>
      <button type="button" className={btn(editor.isActive('underline'))} onClick={() => editor.chain().focus().toggleUnderline().run()} aria-label="Underline" title="Underline">
        <UnderlineIcon size={15} />
      </button>
      <button type="button" className={btn(editor.isActive('strike'))} onClick={() => editor.chain().focus().toggleStrike().run()} aria-label="Strikethrough" title="Strikethrough">
        <StrikethroughIcon size={15} />
      </button>

      <span className="mx-1 h-5 w-px bg-[var(--color-paper-edge)]" />

      {[1, 2, 3].map((level) => (
        <button
          key={level}
          type="button"
          className={cx(btn(editor.isActive('heading', { level })), 'font-semibold')}
          onClick={() => editor.chain().focus().toggleHeading({ level: level as 1 | 2 | 3 }).run()}
          aria-label={`Heading ${level}`}
          title={`Heading ${level}`}
        >
          H{level}
        </button>
      ))}

      <span className="mx-1 h-5 w-px bg-[var(--color-paper-edge)]" />

      <button type="button" className={btn(editor.isActive('bulletList'))} onClick={() => editor.chain().focus().toggleBulletList().run()} aria-label="Bullet list" title="Bullet list">
        <ListIcon size={15} />
      </button>
      <button type="button" className={btn(editor.isActive('orderedList'))} onClick={() => editor.chain().focus().toggleOrderedList().run()} aria-label="Numbered list" title="Numbered list">
        <ListOrderedIcon size={15} />
      </button>
      <button type="button" className={btn(editor.isActive('taskList'))} onClick={() => editor.chain().focus().toggleTaskList().run()} aria-label="Task list" title="Task list">
        <TaskIcon size={15} />
      </button>
      <button type="button" className={btn(editor.isActive('blockquote'))} onClick={() => editor.chain().focus().toggleBlockquote().run()} aria-label="Quote" title="Quote">
        <QuoteIcon size={15} />
      </button>
      <button type="button" className={btn(false)} onClick={() => editor.chain().focus().setHorizontalRule().run()} aria-label="Divider" title="Divider">
        <MinusIcon size={15} />
      </button>
      <button
        type="button"
        className={btn(editor.isActive('table'))}
        onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
        aria-label="Insert table"
        title="Insert table"
      >
        <TableIcon size={15} />
      </button>
      <button
        type="button"
        className={btn(false)}
        onClick={() => {
          const url = window.prompt('Link URL');
          if (url) editor.chain().focus().setLink({ href: url }).run();
        }}
        aria-label="Add link"
        title="Add link"
      >
        <LinkIcon size={15} />
      </button>

      <span className="mx-1 h-5 w-px bg-[var(--color-paper-edge)]" />

      <button type="button" className={btn(false)} onClick={() => editor.chain().focus().undo().run()} disabled={!editor.can().undo()} aria-label="Undo" title="Undo">
        <UndoIcon size={15} />
      </button>
      <button type="button" className={btn(false)} onClick={() => editor.chain().focus().redo().run()} disabled={!editor.can().redo()} aria-label="Redo" title="Redo">
        <RedoIcon size={15} />
      </button>
    </div>
  );
}

/**
 * Owns the room's Awareness instance for the editor's lifetime.
 *
 * Re-created only when the client or document identity changes, so cursor
 * state survives toolbar interactions and re-renders.
 */
function useDocumentAwareness(client: RealtimeClient | null, doc: Y.Doc): Awareness | null {
  const ref = useRef<Awareness | null>(null);

  useEffect(() => {
    if (!client) return;
    ref.current = wireAwareness(client, doc);
    return () => {
      ref.current?.destroy();
      ref.current = null;
    };
  }, [client, doc]);

  return ref.current;
}

/**
 * A real Yjs Awareness instance wired to the realtime socket.
 *
 * Local cursor movements become tagged binary frames the server relays to the
 * room; relayed frames are applied back with the 'remote' origin so they are
 * not re-broadcast (the echo loop the origin check prevents).
 *
 * Owned by the editor through `useDocumentAwareness`; destroyed with it.
 */
function wireAwareness(client: RealtimeClient, doc: Y.Doc): Awareness {
  const awareness = new Awareness(doc);

  awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    if (origin === 'remote') return;
    const clients = [...added, ...updated, ...removed];
    client.sendAwareness(encodeAwarenessUpdate(awareness, clients));
  });

  const off = client.on('awareness', (frame) => {
    try {
      applyAwarenessUpdate(awareness, frame, 'remote');
    } catch {
      // A malformed frame must not take the editor down with it.
    }
  });

  const originalDestroy = awareness.destroy.bind(awareness);
  awareness.destroy = () => {
    off();
    originalDestroy();
  };

  return awareness;
}
