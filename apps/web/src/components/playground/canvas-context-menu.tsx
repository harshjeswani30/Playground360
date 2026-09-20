'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { cx } from '@/components/ui/icons';

/**
 * The canvas context menu.
 *
 * Figma's menu is the reference, and what makes it feel right is not the
 * number of entries — it is that the entries match what you right-clicked, the
 * shortcuts shown are the ones that actually work, and the whole thing is
 * keyboard-navigable. Those are the three properties this component is built
 * around.
 *
 * It is presentational: the caller assembles the entries, because only the
 * caller knows whether the target was a sticky note, an app window or an
 * external resource. What lives here is placement, dismissal and keyboard
 * behaviour — the parts that are identical for every target and easy to get
 * subtly wrong if each call site did them itself.
 *
 * Positioned with `top`/`left` computed from the measured size, never with a
 * CSS `transform`. A transform would be silently overridden by any animation
 * on the element — the exact bug that left the tooltips overlapping their
 * buttons — and a menu in the wrong place is worse than no menu.
 */

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  /** Rendered right-aligned, e.g. `⌘C`. Only ever a shortcut that works. */
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  /** Shown as a second line, for names too long for the row. */
  detail?: string;
  onSelect: () => void;
}

export type ContextMenuEntry = ContextMenuItem | 'separator';

const MARGIN = 8;

export function CanvasContextMenu({
  x,
  y,
  entries,
  onClose,
}: {
  /** Pointer position in viewport coordinates. */
  x: number;
  y: number;
  entries: ContextMenuEntry[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);

  const selectable = useMemo(
    () =>
      entries
        .map((entry, index) => ({ entry, index }))
        .filter(
          (row): row is { entry: ContextMenuItem; index: number } =>
            row.entry !== 'separator' && !row.entry.disabled,
        ),
    [entries],
  );

  /**
   * Flip away from the viewport edges rather than overflowing them.
   *
   * Measured in a layout effect so the corrected position is committed before
   * paint; the menu never appears at the pointer and then jumps.
   */
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;

    const { offsetWidth: width, offsetHeight: height } = element;

    // Flip up/left when there is no room, then clamp as a final guarantee.
    let left = x;
    let top = y;

    if (left + width > window.innerWidth - MARGIN) left = x - width;
    if (top + height > window.innerHeight - MARGIN) top = y - height;

    left = Math.max(MARGIN, Math.min(left, window.innerWidth - width - MARGIN));
    top = Math.max(MARGIN, Math.min(top, window.innerHeight - height - MARGIN));

    setPosition({ top, left });
  }, [x, y, entries]);

  const run = useCallback(
    (item: ContextMenuItem) => {
      if (item.disabled) return;
      // Close first: an action that opens a dialog or navigates must not race
      // a menu that is still mounted and holding focus.
      onClose();
      item.onSelect();
    },
    [onClose],
  );

  // Dismissal: outside click, Escape, scroll, or a resize that would leave the
  // menu pointing at nothing.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
        return;
      }

      if (selectable.length === 0) return;

      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setActiveIndex((current) => {
          const next = current + step;
          if (next < 0) return selectable.length - 1;
          if (next >= selectable.length) return 0;
          return next;
        });
        return;
      }

      if (event.key === 'Enter' && activeIndex >= 0) {
        event.preventDefault();
        const row = selectable[activeIndex];
        if (row) run(row.entry);
      }
    };

    // Capture phase: the menu must win over the canvas's own key handling,
    // which would otherwise treat Escape as "clear selection" and swallow it.
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onClose);
    // `capture` so a scroll inside any container — not just the window —
    // dismisses the menu.
    window.addEventListener('scroll', onClose, true);

    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('scroll', onClose, true);
    };
  }, [onClose, selectable, activeIndex, run]);

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-orientation="vertical"
      className="menu animate-in fixed z-[70]"
      style={{
        top: position?.top ?? y,
        left: position?.left ?? x,
        // Hidden for the single frame before measurement, so the first paint
        // is already in the right place.
        visibility: position ? 'visible' : 'hidden',
        minWidth: '14rem',
      }}
      // The canvas listens for pointer events; a right-click inside the menu
      // must not reach it and re-open a menu behind this one.
      onContextMenu={(event) => event.preventDefault()}
    >
      {entries.map((entry, index) => {
        if (entry === 'separator') {
          return <div key={`sep-${index}`} className="menu-separator" role="separator" />;
        }

        const activeSlot = selectable.findIndex((row) => row.entry.id === entry.id);
        const isActive = activeSlot === activeIndex && activeSlot !== -1;

        return (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            data-active={isActive}
            className={cx('menu-item', entry.danger && 'menu-item-danger')}
            onMouseEnter={() => setActiveIndex(activeSlot)}
            onClick={() => run(entry)}
          >
            {entry.icon ? (
              <span className="flex h-4 w-4 shrink-0 items-center justify-center opacity-80">
                {entry.icon}
              </span>
            ) : (
              // Reserve the column even without an icon, so labels line up
              // across a section that mixes both.
              <span className="h-4 w-4 shrink-0" />
            )}

            <span className="min-w-0 flex-1">
              <span className="block truncate">{entry.label}</span>
              {entry.detail ? (
                <span className="block truncate text-[10px] text-[var(--color-chrome-muted)]">
                  {entry.detail}
                </span>
              ) : null}
            </span>

            {entry.shortcut ? (
              <kbd className="shrink-0 text-[10px] tracking-wide text-[var(--color-chrome-muted)]">
                {entry.shortcut}
              </kbd>
            ) : null}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}
