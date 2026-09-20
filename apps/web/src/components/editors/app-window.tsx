'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type * as Y from 'yjs';
import type { CanvasObject, Capability } from '@playground/shared';
import { canvasDoc } from '@playground/collab';
import { useRealtime } from '@/lib/realtime/hooks';
import { renameAppAction } from '@/lib/actions/apps';
import type { RealtimeClient } from '@/lib/realtime/client';
import { Spinner } from '@/components/ui/primitives';
import { CloseIcon, MinusIcon, cx } from '@/components/ui/icons';
import { DocumentEditor } from './document-editor';
import { SpreadsheetEditor } from './spreadsheet-editor';
import { PresentationEditor } from './presentation-editor';
import { CodeEditor } from './code-editor';

/**
 * A floating app window (§2, §14).
 *
 * Opens when a canvas app object is double-clicked or created. It floats over
 * the viewport — anchored to the screen, not the world — so the playground
 * stays visible around it and the user never feels they left it. Windows are
 * draggable and collapsible; collapsing returns to a compact bar so the canvas
 * breathes again.
 */

type AppKind = 'document' | 'spreadsheet' | 'presentation' | 'code';

const APP_META: Record<AppKind, { title: string; accent: string }> = {
  document: { title: 'Document', accent: 'var(--color-info)' },
  spreadsheet: { title: 'Spreadsheet', accent: 'var(--color-success)' },
  presentation: { title: 'Presentation', accent: 'var(--color-accent)' },
  code: { title: 'Code', accent: '#8b5fb8' },
};

export function AppWindow({
  appObject,
  playgroundDoc,
  client,
  userId,
  userName,
  userColor,
  can,
  onClose,
  onCollapse,
}: {
  appObject: CanvasObject;
  playgroundDoc: Y.Doc;
  client: RealtimeClient | null;
  userId: string;
  userName: string;
  userColor: string;
  can: (capability: Capability) => boolean;
  onClose: () => void;
  onCollapse: (collapsed: boolean) => void;
}) {
  const kind = appObject.type as AppKind;
  const appId = (appObject as { appId?: string }).appId ?? '';
  const title = (appObject as { title?: string }).title ?? APP_META[kind].title;

  const [position, setPosition] = useState(() => ({
    x: Math.max(24, (window.innerWidth - 920) / 2),
    y: Math.max(60, (window.innerHeight - 640) / 2),
  }));
  const [collapsed, setCollapsed] = useState(false);
  const [size, setSize] = useState({ width: 920, height: 640 });
  const dragRef = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  /**
   * Whether the current gesture actually moved the window.
   *
   * A title bar does double duty: drag it to move the window, click it to
   * rename. A browser fires `click` after a drag too, so without this a
   * window that had just been dragged would pop into edit mode on release.
   */
  const didDragRef = useRef(false);
  const resizeRef = useRef<{
    startX: number;
    startY: number;
    startW: number;
    startH: number;
  } | null>(null);

  // The app's own collaborative room.
  const realtime = useRealtime({ kind, entityId: appId });

  const canEdit = can(
    `${kind === 'code' ? 'code' : (kind as 'document' | 'spreadsheet' | 'presentation')}:update` as Capability,
  );

  const startDrag = useCallback(
    (event: React.PointerEvent) => {
      didDragRef.current = false;
      dragRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        originX: position.x,
        originY: position.y,
      };
      (event.target as HTMLElement).setPointerCapture(event.pointerId);
    },
    [position],
  );

  const onDragMove = useCallback(
    (event: React.PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;

      // A few pixels of slop, so a click with a shaky hand still reads as a
      // click rather than a drag.
      if (Math.abs(event.clientX - drag.startX) > 3 || Math.abs(event.clientY - drag.startY) > 3) {
        didDragRef.current = true;
      }

      setPosition({
        x: Math.max(
          -size.width + 120,
          Math.min(window.innerWidth - 80, drag.originX + event.clientX - drag.startX),
        ),
        y: Math.max(
          0,
          Math.min(window.innerHeight - 48, drag.originY + event.clientY - drag.startY),
        ),
      });
    },
    [size.width],
  );

  const endDrag = useCallback(() => {
    dragRef.current = null;
  }, []);

  const startResize = useCallback(
    (event: React.PointerEvent) => {
      resizeRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        startW: size.width,
        startH: size.height,
      };
      (event.target as HTMLElement).setPointerCapture(event.pointerId);
    },
    [size],
  );

  const onResizeMove = useCallback((event: React.PointerEvent) => {
    const resize = resizeRef.current;
    if (!resize) return;
    setSize({
      width: Math.max(420, resize.startW + event.clientX - resize.startX),
      height: Math.max(260, resize.startH + event.clientY - resize.startY),
    });
  }, []);

  const endResize = useCallback(() => {
    resizeRef.current = null;
  }, []);

  // The title is a local draft synced from the prop: the CRDT write on every
  // keystroke is fine, but a controlled-by-prop input would snap back to the
  // stale snapshot whenever anything re-renders mid-typing.
  const [titleDraft, setTitleDraft] = useState(title);
  useEffect(() => setTitleDraft(title), [title]);

  /**
   * Whether the title is currently editable.
   *
   * It used to be an input at all times, which meant the whole title bar was a
   * text field: you could not drag the window by it, and a stray click put a
   * caret in the name. Now the bar is inert until the name itself is clicked.
   */
  const [editingTitle, setEditingTitle] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const titleSizerRef = useRef<HTMLSpanElement>(null);

  const commitTitle = useCallback(() => {
    setEditingTitle(false);

    const next = titleDraft.trim().slice(0, 200);
    if (!next || next === title) {
      setTitleDraft(title);
      return;
    }
    if (!canEdit) return;

    // Two writes, one rename: the canvas card (immediate, CRDT) and the app
    // row itself (search, lists, admin) — otherwise the card says one thing
    // and the document list another.
    canvasDoc.updateObject(playgroundDoc, appObject.id, { title: next }, userId, 'local');
    void renameAppAction(kind, appId, next);
  }, [appId, appObject.id, canEdit, kind, playgroundDoc, title, titleDraft, userId]);

  /**
   * Sizes the field to its contents, and keeps sizing it while you type.
   *
   * Measured against a hidden copy of the text rather than estimated from the
   * character count: the font is proportional, so a `size` attribute or a
   * `ch`-based width is wrong for every string that is not all-"m".
   *
   * The width is written straight to the DOM node instead of through state —
   * it changes on every keystroke, and routing that through a re-render would
   * make typing pay for a layout it does not need.
   */
  useLayoutEffect(() => {
    if (!editingTitle) return;

    const input = titleInputRef.current;
    const sizer = titleSizerRef.current;
    if (!input || !sizer) return;

    // The header keeps a fixed set of controls either side of the title; the
    // field may grow into their space but never over it.
    const chrome = collapsed ? 280 : size.width;
    const maxWidth = Math.max(120, chrome - 150);

    // `px-1` (8px) plus the 1px border on each side, which `box-sizing`
    // includes in the width.
    const wanted = sizer.offsetWidth + 10;
    input.style.width = `${Math.min(wanted, maxWidth)}px`;
  }, [editingTitle, titleDraft, size.width, collapsed]);

  // Focus and select on entry, so renaming replaces the old name rather than
  // making the user clear it first.
  useEffect(() => {
    if (!editingTitle) return;
    const input = titleInputRef.current;
    input?.focus();
    input?.select();
  }, [editingTitle]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        // Only close when focus is inside this window.
        const active = document.activeElement;
        if (active && (active as HTMLElement).closest?.('[data-app-window]')) {
          event.preventDefault();
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return (
    <div
      data-app-window
      className="fixed z-30 flex flex-col overflow-hidden rounded-xl border border-[var(--color-paper-edge)] bg-[var(--color-paper-raised)] shadow-[var(--shadow-panel)]"
      style={{
        left: position.x,
        top: position.y,
        width: collapsed ? 280 : size.width,
        height: collapsed ? 42 : size.height,
      }}
    >
      {/* Title bar */}
      <div
        // `relative` contains the off-screen text sizer used to measure the
        // title, so it can never contribute to the page's scroll area.
        className="relative flex h-[42px] shrink-0 cursor-grab items-center gap-2 border-b border-[var(--color-paper-edge)] bg-[var(--color-paper-sunken)] px-3 active:cursor-grabbing"
        onPointerDown={startDrag}
        onPointerMove={onDragMove}
        onPointerUp={endDrag}
      >
        <span
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: APP_META[kind].accent }}
        />

        {editingTitle ? (
          <>
            <input
              ref={titleInputRef}
              type="text"
              value={titleDraft}
              onChange={(event) => setTitleDraft(event.target.value)}
              onBlur={commitTitle}
              className="min-w-0 rounded border border-[var(--color-accent)] bg-[var(--color-paper-raised)] px-1 text-[13px] font-semibold text-[var(--color-ink)] outline-none"
              aria-label={`${APP_META[kind].title} name`}
              // Selecting text inside the field must not drag the window.
              onPointerDown={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur();
                if (event.key === 'Escape') {
                  setTitleDraft(title);
                  setEditingTitle(false);
                  return;
                }
                // Keep keystrokes away from the canvas shortcuts behind us.
                event.stopPropagation();
              }}
            />

            {/*
              An invisible copy of the text, used only to measure it. Kept out
              of layout (`absolute` + `invisible`) and matched to the input's
              font so the two agree exactly. `whitespace-pre` matters: without
              it the browser collapses a trailing space and the field refuses to
              grow when you type one.
            */}
            <span
              ref={titleSizerRef}
              aria-hidden
              className="invisible pointer-events-none absolute text-[13px] font-semibold whitespace-pre"
            >
              {titleDraft || ' '}
            </span>
          </>
        ) : (
          <button
            type="button"
            // A drag ends in a click; only a click that did not move opens the
            // rename field.
            onClick={() => {
              if (didDragRef.current) return;
              if (!canEdit) return;
              setEditingTitle(true);
            }}
            disabled={!canEdit}
            className={cx(
              'min-w-0 truncate rounded border border-transparent px-1 text-left text-[13px] font-semibold text-[var(--color-ink)]',
              canEdit && 'cursor-text hover:border-[var(--color-paper-edge)]',
            )}
            aria-label={`${APP_META[kind].title} name — click to rename`}
            title={canEdit ? 'Click to rename' : undefined}
          >
            {title}
          </button>
        )}

        {/*
          The title sits at its natural width, so this spacer is what keeps the
          type label and the window controls pinned to the right. It also
          widens the draggable area: every pixel of the bar that is not the
          title or a button moves the window.
        */}
        <span className="min-w-2 flex-1" aria-hidden />

        <span className="shrink-0 text-[10px] font-medium tracking-wide text-[var(--color-ink-faint)] uppercase">
          {APP_META[kind].title}
        </span>

        <button
          type="button"
          className="rounded p-1 text-[var(--color-ink-soft)] hover:bg-[rgb(0_0_0/0.06)]"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => {
            setCollapsed((value) => {
              onCollapse(!value);
              return !value;
            });
          }}
          aria-label={collapsed ? 'Expand window' : 'Collapse window'}
        >
          <MinusIcon size={14} />
        </button>
        <button
          type="button"
          className="rounded p-1 text-[var(--color-ink-soft)] hover:bg-[rgb(0_0_0/0.06)]"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={onClose}
          aria-label="Close window"
        >
          <CloseIcon size={14} />
        </button>
      </div>

      {/* Content */}
      {!collapsed ? (
        <div className="min-h-0 flex-1">
          {!realtime.doc ? (
            <div className="flex h-full items-center justify-center">
              <span className="flex items-center gap-2 text-sm text-[var(--color-ink-soft)]">
                <Spinner size={15} /> Opening {APP_META[kind].title.toLowerCase()}…
              </span>
            </div>
          ) : kind === 'document' ? (
            <DocumentEditor
              doc={realtime.doc}
              client={realtime.client}
              user={{ name: userName, color: userColor }}
              editable={canEdit && !realtime.doc.isDestroyed}
            />
          ) : kind === 'spreadsheet' ? (
            <SpreadsheetEditor doc={realtime.doc} editable={canEdit} />
          ) : kind === 'presentation' ? (
            <PresentationEditor
              doc={realtime.doc}
              client={realtime.client}
              editable={canEdit}
              isPresenter={realtime.isPresenter}
            />
          ) : (
            <CodeEditor
              doc={realtime.doc}
              projectId={appId}
              entryPath={null}
              editable={canEdit}
              canExecute={can('code:execute')}
            />
          )}
        </div>
      ) : null}

      {/* Resize handle */}
      {!collapsed ? (
        <div
          className="absolute right-0 bottom-0 h-4 w-4 cursor-nwse-resize"
          onPointerDown={startResize}
          onPointerMove={onResizeMove}
          onPointerUp={endResize}
          aria-hidden
        >
          <svg className="h-full w-full text-[var(--color-ink-faint)]" viewBox="0 0 16 16">
            <path
              d="M14 6 6 14M14 10l-4 4M14 14h0"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
            />
          </svg>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Manages the set of open app windows.
 *
 * Multiple windows can be open at once — that is the "operating system inside
 * the canvas" idea from §2.
 *
 * It stores **ids**, not objects, and resolves each one against the live CRDT.
 * Storing the object itself was a bug with a very visible symptom: the window
 * captured a snapshot at open time, so renaming a document updated the canvas
 * card and the database but left the window's own title bar showing the old
 * name indefinitely. Anything another participant renamed had the same problem.
 *
 * Only entries belonging to an open window are observed, not the whole
 * document. A naive `doc.on('update')` would re-render every open window on
 * every stroke of somebody's pen.
 */
export function useOpenApps(doc: Y.Doc | null) {
  const [ids, setIds] = useState<string[]>([]);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!doc || ids.length === 0) return;

    const objects = canvasDoc.getObjects(doc);
    const detach: (() => void)[] = [];

    for (const id of ids) {
      const entry = objects.get(id);
      if (!entry) continue;

      const onEntryChange = () => setRevision((value) => value + 1);
      entry.observe(onEntryChange);
      detach.push(() => entry.unobserve(onEntryChange));
    }

    return () => {
      for (const off of detach) off();
    };
  }, [doc, ids]);

  const openApps = useMemo(() => {
    if (!doc) return [];

    const resolved: CanvasObject[] = [];
    for (const id of ids) {
      const object = canvasDoc.readObjectById(doc, id);
      // An object deleted while its window was open closes the window, rather
      // than leaving a floating editor for something that no longer exists.
      if (object && !object.deleted) resolved.push(object);
    }
    return resolved;
    // `revision` is the invalidation signal from the Yjs entries themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, ids, revision]);

  const open = useCallback((object: CanvasObject) => {
    setIds((current) => (current.includes(object.id) ? current : [...current, object.id]));
  }, []);

  const close = useCallback((objectId: string) => {
    setIds((current) => current.filter((id) => id !== objectId));
  }, []);

  return { openApps, open, close };
}
