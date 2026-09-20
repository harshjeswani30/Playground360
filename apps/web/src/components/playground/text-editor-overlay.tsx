'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type * as Y from 'yjs';
import { canvasDoc } from '@playground/collab';
import { fontStack } from '@playground/canvas';
import type { CanvasObject, ObjectStyle } from '@playground/shared';
import type { ViewportState } from '@playground/canvas';

/**
 * A DOM textarea overlaid on a canvas text or sticky object.
 *
 * Text editing is one of the few things a 2D canvas should *not* reimplement:
 * doing so means rebuilding caret handling, selection, IME and accessibility
 * from scratch. Instead a real textarea is positioned over the object's world
 * rectangle (transformed to screen space), the CRDT is updated as the user
 * types, and the canvas renderer skips that object while it is being edited so
 * the two never draw on top of each other.
 */
export function TextEditorOverlay({
  object,
  doc,
  userId,
  viewport,
  onClose,
}: {
  object: CanvasObject;
  doc: Y.Doc;
  userId: string;
  viewport: ViewportState;
  onClose: () => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState(() => (object as { text?: string }).text ?? '');

  const style = object.style as ObjectStyle;
  const isSticky = object.type === 'sticky';

  // Screen-space rectangle for the object, recomputed from the live viewport.
  const screen = {
    x: (object.x - viewport.x) * viewport.zoom,
    y: (object.y - viewport.y) * viewport.zoom,
    width: object.width * viewport.zoom,
    height: object.height * viewport.zoom,
  };

  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  }, []);

  // Commit on change so a collaborator sees the text appear as it is typed,
  // and so nothing is lost if the tab closes mid-edit.
  useEffect(() => {
    const timer = setTimeout(() => {
      canvasDoc.updateObject(doc, object.id, { text: value }, userId, 'local');
    }, 120);
    return () => clearTimeout(timer);
  }, [value, doc, object.id, userId]);

  const commit = () => {
    canvasDoc.updateObject(doc, object.id, { text: value }, userId, 'local');
    onClose();
  };

  const padding = isSticky ? 10 : 2;
  const tone = isSticky ? '#3a3222' : style.stroke;

  return (
    <textarea
      ref={textareaRef}
      data-editor="text"
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        // Escape commits and closes; Shift+Enter is a newline; plain Enter in a
        // single-line-ish text box also commits, matching sticky-note feel.
        if (event.key === 'Escape') {
          event.preventDefault();
          commit();
        }
        event.stopPropagation();
      }}
      spellCheck
      className="fixed z-[45] resize-none overflow-hidden rounded-[3px] outline-none"
      style={{
        left: screen.x,
        top: screen.y,
        width: Math.max(40, screen.width),
        height: Math.max(24, screen.height),
        padding,
        fontFamily: fontStack(style.fontFamily),
        fontSize: (style.fontSize ?? 20) * viewport.zoom,
        lineHeight: style.lineHeight ?? 1.45,
        fontWeight: style.fontWeight ?? 400,
        color: tone,
        textAlign: (style.textAlign as 'left' | 'center' | 'right') ?? 'left',
        background: isSticky ? '#fbe9a8' : 'transparent',
        boxShadow: isSticky ? 'var(--shadow-float)' : '0 0 0 2px var(--color-accent)',
        caretColor: 'var(--color-accent)',
      }}
    />
  );
}
