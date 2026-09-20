'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { cx, CloseIcon, CheckIcon, AlertIcon } from './icons';

/**
 * Interaction primitives.
 *
 * Deliberately hand-built rather than pulled from a component library: the
 * playground needs a modal that can sit above a canvas without stealing its
 * pointer events, a menu that positions itself against a floating toolbar, and
 * focus behaviour tuned for a spatial surface. A generic library would need
 * fighting on all three.
 */

// ---------------------------------------------------------------------------
// Portal
// ---------------------------------------------------------------------------

function Portal({ children }: { children: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  return createPortal(children, document.body);
}

// ---------------------------------------------------------------------------
// Dialog
// ---------------------------------------------------------------------------

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  /** sm = confirmations, md = forms, lg = settings, xl = data tables. */
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Prevents dismissal while a submit is in flight. */
  busy?: boolean;
}

const DIALOG_WIDTH = {
  sm: 'max-w-sm',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
} as const;

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  busy = false,
}: DialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    if (!open) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.stopPropagation();
        onClose();
        return;
      }

      // Focus trap: Tab must not escape the dialog into the canvas behind it.
      if (event.key !== 'Tab' || !panelRef.current) return;

      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;

      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);

    // Move focus in, skipping the close button so a form's first field wins.
    const timer = window.setTimeout(() => {
      const target = panelRef.current?.querySelector<HTMLElement>(
        'input:not([type="hidden"]), textarea, select, [data-autofocus]',
      );
      (target ?? panelRef.current)?.focus();
    }, 30);

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      window.clearTimeout(timer);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus?.();
    };
  }, [open, onClose, busy]);

  if (!open) return null;

  return (
    <Portal>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <button
          type="button"
          aria-label="Close dialog"
          className="absolute inset-0 bg-[rgb(28_26_24/0.45)] backdrop-blur-[2px]"
          onClick={() => !busy && onClose()}
          tabIndex={-1}
        />

        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={description ? descriptionId : undefined}
          tabIndex={-1}
          className={cx(
            'panel animate-pop relative flex max-h-[calc(100vh-2rem)] w-full flex-col outline-none',
            DIALOG_WIDTH[size],
          )}
        >
          <header className="flex items-start justify-between gap-4 border-b border-[var(--color-paper-edge)] px-6 py-4">
            <div className="min-w-0">
              <h2 id={titleId} className="text-base font-semibold text-[var(--color-ink)]">
                {title}
              </h2>
              {description ? (
                <p id={descriptionId} className="mt-1 text-sm text-[var(--color-ink-soft)]">
                  {description}
                </p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="btn btn-ghost btn-icon -mr-2 -mt-1 shrink-0"
              aria-label="Close"
            >
              <CloseIcon size={16} />
            </button>
          </header>

          <div className="chrome-scroll min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>

          {footer ? (
            <footer className="flex items-center justify-end gap-2 border-t border-[var(--color-paper-edge)] px-6 py-4">
              {footer}
            </footer>
          ) : null}
        </div>
      </div>
    </Portal>
  );
}

// ---------------------------------------------------------------------------
// Confirm
// ---------------------------------------------------------------------------

export interface ConfirmProps {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export function Confirm({
  open,
  onCancel,
  onConfirm,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
}: ConfirmProps) {
  const [busy, setBusy] = useState(false);

  const handleConfirm = useCallback(async () => {
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
    }
  }, [onConfirm]);

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      busy={busy}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={cx('btn', danger ? 'btn-danger' : 'btn-primary')}
            onClick={handleConfirm}
            disabled={busy}
            data-autofocus
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </>
      }
    >
      <p className="text-sm leading-relaxed text-[var(--color-ink-soft)]">{message}</p>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Dropdown menu
// ---------------------------------------------------------------------------

export interface MenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface DropdownProps {
  trigger: (props: {
    open: boolean;
    toggle: () => void;
    ref: React.Ref<HTMLButtonElement>;
  }) => ReactNode;
  items: (MenuItem | 'separator')[];
  align?: 'start' | 'end';
  side?: 'bottom' | 'top';
}

export function Dropdown({ trigger, items, align = 'start', side = 'bottom' }: DropdownProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(-1);

  const selectable = useMemo(
    () => items.filter((item): item is MenuItem => item !== 'separator' && !item.disabled),
    [items],
  );

  const reposition = useCallback(() => {
    const element = triggerRef.current;
    if (!element) return;

    const rect = element.getBoundingClientRect();
    const menuWidth = menuRef.current?.offsetWidth ?? 200;
    const menuHeight = menuRef.current?.offsetHeight ?? 0;

    let left = align === 'end' ? rect.right - menuWidth : rect.left;
    let top = side === 'top' ? rect.top - menuHeight - 6 : rect.bottom + 6;

    // Keep the menu on screen: a toolbar near the right edge would otherwise
    // open a menu that is half off the viewport.
    const margin = 8;
    left = Math.max(margin, Math.min(left, window.innerWidth - menuWidth - margin));
    if (top + menuHeight > window.innerHeight - margin) top = rect.top - menuHeight - 6;
    top = Math.max(margin, top);

    setPosition({ top, left });
  }, [align, side]);

  useEffect(() => {
    if (!open) {
      setActiveIndex(-1);
      return;
    }

    reposition();

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActiveIndex((index) => (index + 1) % Math.max(1, selectable.length));
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActiveIndex((index) => (index - 1 + selectable.length) % Math.max(1, selectable.length));
        return;
      }
      if (event.key === 'Enter' && activeIndex >= 0) {
        event.preventDefault();
        selectable[activeIndex]?.onSelect();
        setOpen(false);
      }
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);

    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [open, reposition, selectable, activeIndex]);

  const toggle = useCallback(() => setOpen((value) => !value), []);

  return (
    <>
      {trigger({ open, toggle, ref: triggerRef })}

      {open ? (
        <Portal>
          <div
            ref={menuRef}
            role="menu"
            className="menu animate-in fixed z-[70]"
            style={{ top: position?.top ?? -9999, left: position?.left ?? -9999 }}
          >
            {items.map((item, index) => {
              if (item === 'separator') {
                // eslint-disable-next-line react/no-array-index-key
                return <div key={`separator-${index}`} className="menu-separator" />;
              }

              const selectableIndex = selectable.indexOf(item);

              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  className={cx('menu-item', item.danger && 'menu-item-danger')}
                  data-active={selectableIndex === activeIndex}
                  disabled={item.disabled}
                  onMouseEnter={() => setActiveIndex(selectableIndex)}
                  onClick={() => {
                    item.onSelect();
                    setOpen(false);
                  }}
                >
                  {item.icon ? <span className="shrink-0 opacity-80">{item.icon}</span> : null}
                  <span className="flex-1 truncate">{item.label}</span>
                  {item.shortcut ? (
                    <kbd className="shrink-0 text-[11px] text-[var(--color-chrome-muted)]">
                      {item.shortcut}
                    </kbd>
                  ) : null}
                </button>
              );
            })}
          </div>
        </Portal>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// Tooltip
// ---------------------------------------------------------------------------

type TooltipSide = 'top' | 'bottom' | 'left' | 'right';

const TOOLTIP_OFFSET = 8;
/** Gap kept between the label and the viewport edge. */
const TOOLTIP_EDGE = 8;

interface TipSize {
  width: number;
  height: number;
}

/**
 * Chooses where a tooltip actually goes, and returns its final top-left corner.
 *
 * Two bugs are fixed here, and the second one is why the first was not enough.
 *
 * **The label was clipped.** `preferred` is a hint, not a decision: a label
 * anchored to a control on the bottom edge of the window has nowhere to go
 * below, so rendering it there put it off-screen. The bottom control row
 * (microphone, camera, zoom) hit exactly that — every one of its labels was
 * cut off.
 *
 * **The placement did not apply at all.** The tooltip carried its position as
 * a CSS `transform` (`translate(-50%, -100%)` and friends), but it is also
 * styled with `.animate-in`, whose `fade-slide-in` keyframes animate
 * `transform`. A CSS animation outranks an inline style in the cascade, so the
 * animation's `transform: translateY(0)` won from the moment it finished and
 * every tooltip rendered with its top-left corner *on* the anchor instead of
 * centred and offset. That is what left labels overlapping their buttons and
 * hanging off the bottom of the screen.
 *
 * So the transform is gone. Coordinates are computed from the measured size,
 * which also removes the guesswork: the box is placed exactly, then clamped
 * into the viewport.
 */
function resolveTooltipPlacement(
  anchor: {
    top: number;
    bottom: number;
    left: number;
    right: number;
    width: number;
    height: number;
  },
  size: TipSize | null,
  preferred: TooltipSide,
  viewport: { width: number; height: number },
): { top: number; left: number; measured: boolean } {
  const width = size?.width ?? 0;
  const height = size?.height ?? 0;

  const fits: Record<TooltipSide, boolean> = {
    top: anchor.top - TOOLTIP_OFFSET - height >= 0,
    bottom: anchor.bottom + TOOLTIP_OFFSET + height <= viewport.height,
    left: anchor.left - TOOLTIP_OFFSET - width >= 0,
    right: anchor.right + TOOLTIP_OFFSET + width <= viewport.width,
  };

  const opposite: Record<TooltipSide, TooltipSide> = {
    top: 'bottom',
    bottom: 'top',
    left: 'right',
    right: 'left',
  };

  const chosen: TooltipSide =
    !fits[preferred] && fits[opposite[preferred]] ? opposite[preferred] : preferred;

  const centreX = anchor.left + anchor.width / 2;
  const centreY = anchor.top + anchor.height / 2;

  let top: number;
  let left: number;

  switch (chosen) {
    case 'top':
      top = anchor.top - TOOLTIP_OFFSET - height;
      left = centreX - width / 2;
      break;
    case 'bottom':
      top = anchor.bottom + TOOLTIP_OFFSET;
      left = centreX - width / 2;
      break;
    case 'left':
      top = centreY - height / 2;
      left = anchor.left - TOOLTIP_OFFSET - width;
      break;
    case 'right':
      top = centreY - height / 2;
      left = anchor.right + TOOLTIP_OFFSET;
      break;
  }

  // Final clamp. The flip above is a preference; this is the guarantee — a
  // control hard against an edge must still yield a readable label.
  const maxLeft = Math.max(TOOLTIP_EDGE, viewport.width - TOOLTIP_EDGE - width);
  const maxTop = Math.max(TOOLTIP_EDGE, viewport.height - TOOLTIP_EDGE - height);

  return {
    top: Math.min(Math.max(top, TOOLTIP_EDGE), maxTop),
    left: Math.min(Math.max(left, TOOLTIP_EDGE), maxLeft),
    measured: size !== null,
  };
}

export function Tooltip({
  label,
  shortcut,
  children,
  side = 'bottom',
}: {
  label: string;
  shortcut?: string;
  children: ReactNode;
  side?: TooltipSide;
}) {
  const [visible, setVisible] = useState(false);
  /** The anchor's rect, captured when the pointer arrives. */
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  /** Measured once the label exists in the DOM. */
  const [size, setSize] = useState<TipSize | null>(null);
  const [viewport, setViewport] = useState<{ width: number; height: number } | null>(null);

  const tipRef = useRef<HTMLSpanElement>(null);
  const wrapperRef = useRef<HTMLSpanElement>(null);

  /** Records a measured size, leaving state untouched when nothing changed. */
  const recordSize = useCallback((rect: DOMRect) => {
    setSize((current) =>
      current && current.width === rect.width && current.height === rect.height
        ? current
        : { width: rect.width, height: rect.height },
    );
  }, []);

  /**
   * A callback ref, not an effect, and that distinction is load-bearing.
   *
   * The label renders inside `<Portal>`, which returns null on its first pass
   * (it waits for its own effect so server rendering is safe). A
   * `useLayoutEffect` here therefore runs while `tipRef.current` is still null
   * and — because its dependencies never change again — never runs a second
   * time. The label was never measured, so it never flipped away from the
   * clipped side, which is precisely the bug this placement logic exists to
   * fix.
   *
   * A callback ref fires at the moment the node is attached, which is after
   * the portal has rendered it.
   */
  const measureTip = useCallback(
    (node: HTMLSpanElement | null) => {
      tipRef.current = node;
      if (!node) return;
      recordSize(node.getBoundingClientRect());
    },
    [recordSize],
  );

  /**
   * Shows the label the moment the pointer arrives.
   *
   * There used to be a 400ms delay to stop tooltips flashing as the pointer
   * swept across a toolbar. That traded away the thing a tooltip is for: a
   * label that appears after you have already moved on is not an answer, it is
   * a late echo. Showing immediately is what makes the toolbar feel like it is
   * responding rather than catching up.
   */
  const show = useCallback(() => {
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return;

    setAnchor(rect);
    setSize(null);
    setViewport({ width: window.innerWidth, height: window.innerHeight });
    setVisible(true);
  }, []);

  const hide = useCallback(() => {
    setVisible(false);
    setAnchor(null);
    setSize(null);
  }, []);

  // Re-measure when the text changes while the label is already up — "Mute"
  // becoming "Unmute" changes the width, and an unmeasured width can put the
  // label back over an edge.
  useLayoutEffect(() => {
    if (!visible) return;
    const node = tipRef.current;
    if (!node) return;
    recordSize(node.getBoundingClientRect());
  }, [visible, label, shortcut, recordSize]);

  const placement =
    anchor && viewport ? resolveTooltipPlacement(anchor, size, side, viewport) : null;

  return (
    <span
      ref={wrapperRef}
      className="inline-flex"
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      // Dismissed on press, not on click. The label has done its job the
      // instant the user acts, and leaving it up through a click means it is
      // still sitting over the UI while whatever it triggered happens —
      // a dropdown opening underneath a stale hint.
      onPointerDown={hide}
      onClick={hide}
    >
      {children}
      {visible && placement ? (
        <Portal>
          <span
            ref={measureTip}
            role="tooltip"
            // Hidden for the single frame it takes to measure; a
            // `visibility: hidden` element still reports a valid rect.
            //
            // `animate-in` animates `transform`, which outranks an inline
            // transform — so position is expressed purely as top/left here.
            className={cx('tooltip animate-in fixed', !placement.measured && 'invisible')}
            style={{ top: placement.top, left: placement.left }}
          >
            {label}
            {shortcut ? (
              <kbd className="ml-2 rounded bg-[rgb(255_255_255/0.12)] px-1 py-0.5 text-[10px]">
                {shortcut}
              </kbd>
            ) : null}
          </span>
        </Portal>
      ) : null}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

export interface Toast {
  id: string;
  kind: 'success' | 'error' | 'info';
  message: string;
  /** Optional recovery action, per §57 ("provide useful recovery actions"). */
  action?: { label: string; onClick: () => void };
}

interface ToastContextValue {
  toast: (toast: Omit<Toast, 'id'>) => void;
  success: (message: string) => void;
  error: (message: string, action?: Toast['action']) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((current) => current.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    (input: Omit<Toast, 'id'>) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((current) => [...current.slice(-3), { ...input, id }]);

      // Errors stay longer, and ones with an action stay until dismissed.
      if (!input.action) {
        window.setTimeout(() => dismiss(id), input.kind === 'error' ? 7_000 : 4_000);
      }
    },
    [dismiss],
  );

  const value = useMemo<ToastContextValue>(
    () => ({
      toast,
      success: (message) => toast({ kind: 'success', message }),
      error: (message, action) => toast({ kind: 'error', message, action }),
    }),
    [toast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <Portal>
        <div
          className="pointer-events-none fixed bottom-4 left-1/2 z-[80] flex -translate-x-1/2 flex-col items-center gap-2"
          role="status"
          aria-live="polite"
        >
          {toasts.map((item) => (
            <div
              key={item.id}
              className="panel-chrome animate-in pointer-events-auto flex max-w-md items-center gap-3 px-4 py-2.5 text-sm"
            >
              <span
                className={cx(
                  'shrink-0',
                  item.kind === 'success' && 'text-[var(--color-success)]',
                  item.kind === 'error' && 'text-[var(--color-danger)]',
                  item.kind === 'info' && 'text-[var(--color-info)]',
                )}
              >
                {item.kind === 'success' ? <CheckIcon size={16} /> : <AlertIcon size={16} />}
              </span>
              <span className="min-w-0 flex-1">{item.message}</span>
              {item.action ? (
                <button
                  type="button"
                  className="shrink-0 text-[13px] font-medium text-[var(--color-accent)] hover:underline"
                  onClick={() => {
                    item.action?.onClick();
                    dismiss(item.id);
                  }}
                >
                  {item.action.label}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => dismiss(item.id)}
                className="shrink-0 opacity-50 transition-opacity hover:opacity-100"
                aria-label="Dismiss"
              >
                <CloseIcon size={14} />
              </button>
            </div>
          ))}
        </div>
      </Portal>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside a ToastProvider');
  return context;
}

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------

export function Avatar({
  name,
  src,
  color,
  size = 32,
  ring,
  title,
}: {
  name: string;
  src?: string | null;
  color?: string | null;
  size?: number;
  ring?: string;
  title?: string;
}) {
  const initials = useMemo(() => {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
    return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
  }, [name]);

  return (
    <span
      title={title ?? name}
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold text-white select-none"
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, size * 0.38),
        backgroundColor: color ?? 'var(--color-ink-soft)',
        boxShadow: ring ? `0 0 0 2px var(--color-paper), 0 0 0 4px ${ring}` : undefined,
      }}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" className="h-full w-full object-cover" draggable={false} />
      ) : (
        initials
      )}
    </span>
  );
}

export function Spinner({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={cx('animate-spin', className)}
      aria-hidden="true"
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke="currentColor"
        strokeWidth="2.5"
        opacity="0.2"
        fill="none"
      />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      {icon ? <div className="mb-4 text-[var(--color-ink-faint)]">{icon}</div> : null}
      <h3 className="text-sm font-semibold text-[var(--color-ink)]">{title}</h3>
      {description ? (
        <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-[var(--color-ink-soft)]">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}
