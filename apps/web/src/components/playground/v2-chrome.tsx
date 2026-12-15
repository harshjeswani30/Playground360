'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { spaceColor } from '@playground/canvas';
import { Tooltip, useToast } from '@/components/ui/primitives';
import { ClockIcon, CloseIcon, LinkIcon, RedoIcon, UndoIcon, cx } from '@/components/ui/icons';
import type { FrameSummary } from './use-canvas-controller';

/**
 * v2 canvas chrome pieces that have no older equivalent: the spaces switcher,
 * the history pill, the share button and the personal focus timer.
 */

// ---------------------------------------------------------------------------
// Spaces switcher
// ---------------------------------------------------------------------------

/**
 * Top-centre segmented control over the board's top-level frames ("spaces").
 *
 * Choosing one flies the camera there; the active tab also follows the
 * camera as the user pans. A sliding white indicator marks the active tab.
 * Hidden on a board with no frames — there is nothing to switch between.
 */
export function SpacesSwitcher({
  frames,
  activeId,
  onSelect,
}: {
  frames: FrameSummary[];
  /** A frame id, or 'all' for the whole board. */
  activeId: string;
  onSelect: (id: string) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const indicator = indicatorRef.current;
    const target = listRef.current?.querySelector<HTMLElement>(`[data-space="${activeId}"]`);
    if (!indicator || !target) {
      if (indicator) indicator.style.opacity = '0';
      return;
    }
    indicator.style.opacity = '1';
    indicator.style.width = `${target.offsetWidth}px`;
    indicator.style.transform = `translateX(${target.offsetLeft - 4}px)`;
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });

  if (frames.length === 0) return null;

  return (
    <nav
      aria-label="Spaces"
      className="overlay top-3 left-1/2 max-w-[calc(100vw-900px)] -translate-x-1/2 max-[1180px]:top-[72px] max-[1180px]:right-3 max-[1180px]:left-auto max-[1180px]:max-w-[calc(100vw-340px)] max-[1180px]:translate-x-0 max-[760px]:left-3 max-[760px]:max-w-none"
    >
      <div ref={listRef} role="tablist" className="glass space-tabs">
        <span ref={indicatorRef} className="space-ind" aria-hidden />
        <SpaceTab id="all" label="Everything" active={activeId === 'all'} onSelect={onSelect}>
          <span
            className="space-dot"
            style={{
              background:
                'conic-gradient(var(--color-space-study), var(--color-space-build), var(--color-space-plan), var(--color-space-study))',
            }}
          />
        </SpaceTab>
        {frames.map((frame) => (
          <SpaceTab
            key={frame.id}
            id={frame.id}
            label={frame.name}
            active={activeId === frame.id}
            onSelect={onSelect}
          >
            <span className="space-dot" style={{ backgroundColor: spaceColor(frame.id) }} />
          </SpaceTab>
        ))}
      </div>
    </nav>
  );
}

function SpaceTab({
  id,
  label,
  active,
  onSelect,
  children,
}: {
  id: string;
  label: string;
  active: boolean;
  onSelect: (id: string) => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      data-space={id}
      className="space-tab"
      onClick={() => onSelect(id)}
      title={label}
    >
      {children}
      <span>{label}</span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// History pill
// ---------------------------------------------------------------------------

/** Undo and redo, bottom-left, out of the dock so the dock stays about making. */
export function HistoryPill({
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
}) {
  return (
    <div className="toolbar" role="group" aria-label="History">
      <Tooltip label="Undo" shortcut="⌘Z" side="top">
        <button
          type="button"
          className="tool-button"
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="Undo"
        >
          <UndoIcon size={18} />
        </button>
      </Tooltip>
      <Tooltip label="Redo" shortcut="⇧⌘Z" side="top">
        <button
          type="button"
          className="tool-button"
          onClick={onRedo}
          disabled={!canRedo}
          aria-label="Redo"
        >
          <RedoIcon size={18} />
        </button>
      </Tooltip>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Share
// ---------------------------------------------------------------------------

/**
 * Copies this playground's address. Access is still decided by membership on
 * the server, so the copy says who can open it rather than implying anyone can.
 */
export function ShareButton() {
  const toast = useToast();

  return (
    <button
      type="button"
      className="btn-ink"
      onClick={() => {
        void navigator.clipboard
          .writeText(window.location.href)
          .then(() => toast.success('Link copied. People with access to this playground can open it.'))
          .catch(() => toast.error('Your browser blocked copying. Copy the address bar instead.'));
      }}
    >
      <LinkIcon size={16} />
      <span className="max-[760px]:hidden">Share</span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Focus timer
// ---------------------------------------------------------------------------

const FOCUS_PRESETS = [15, 25, 50] as const;
const FOCUS_STORAGE_KEY = 'playground.focusTimer';

interface FocusState {
  /** Epoch ms when the session ends; null while idle. */
  endsAt: number | null;
  totalMs: number;
}

function readFocusState(): FocusState {
  try {
    const raw = window.localStorage.getItem(FOCUS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as FocusState;
      if (typeof parsed.totalMs === 'number') return parsed;
    }
  } catch {
    // Unavailable or corrupt storage: start idle.
  }
  return { endsAt: null, totalMs: 25 * 60_000 };
}

function writeFocusState(state: FocusState) {
  try {
    window.localStorage.setItem(FOCUS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // The timer still runs for this tab.
  }
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * A personal focus timer. Kept in this browser only — it is about the
 * viewer's own attention, not shared board state — and it survives reloads,
 * so a study session is not lost to a refresh.
 */
export function FocusTimer() {
  const toast = useToast();
  const [state, setState] = useState<FocusState>({ endsAt: null, totalMs: 25 * 60_000 });
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => setState(readFocusState()), []);

  const running = state.endsAt !== null;
  const remaining = running ? state.endsAt! - now : state.totalMs;

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [running]);

  useEffect(() => {
    if (running && remaining <= 0) {
      const next = { endsAt: null, totalMs: state.totalMs };
      setState(next);
      writeFocusState(next);
      toast.success('Focus session complete. Take a short break.');
    }
  }, [running, remaining, state.totalMs, toast]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const start = (minutes: number) => {
    const next = { endsAt: Date.now() + minutes * 60_000, totalMs: minutes * 60_000 };
    setNow(Date.now());
    setState(next);
    writeFocusState(next);
    setOpen(false);
  };

  const stop = () => {
    const next = { endsAt: null, totalMs: state.totalMs };
    setState(next);
    writeFocusState(next);
  };

  const progress = running ? Math.min(1, Math.max(0, remaining / state.totalMs)) : 1;
  const circumference = 2 * Math.PI * 8;

  return (
    <div ref={wrapperRef} className="relative">
      {running ? (
        <div className="glass flex h-11 items-center gap-2 pr-1.5 pl-3">
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden>
            <circle cx="10" cy="10" r="8" fill="none" stroke="rgb(17 18 22 / 0.1)" strokeWidth="2.5" />
            <circle
              cx="10"
              cy="10"
              r="8"
              fill="none"
              stroke="var(--color-space-study)"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - progress)}
              transform="rotate(-90 10 10)"
              style={{ transition: 'stroke-dashoffset 500ms linear' }}
            />
          </svg>
          <span className="text-[14px] font-semibold tabular-nums" aria-live="off">
            Focus {formatClock(remaining)}
          </span>
          <Tooltip label="Stop focus session">
            <button
              type="button"
              className="grid h-8 w-8 place-items-center rounded-[10px] text-[var(--color-chrome-muted)] transition-colors duration-200 hover:bg-[var(--color-chrome-hover)] hover:text-[var(--color-chrome-text)]"
              onClick={stop}
              aria-label="Stop focus session"
            >
              <CloseIcon size={14} />
            </button>
          </Tooltip>
        </div>
      ) : (
        <button
          type="button"
          className="glass flex h-11 items-center gap-2 px-3.5 text-[13.5px] font-semibold text-[var(--color-chrome-text)] transition-colors duration-200 hover:bg-white"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
        >
          <ClockIcon size={15} />
          Focus
        </button>
      )}

      {open && !running ? (
        <div className="panel-chrome animate-in absolute top-[calc(100%+8px)] left-0 z-[60] w-56 p-2">
          <p className="px-2 pt-1 pb-2 text-[12.5px] font-semibold text-[var(--color-chrome-muted)]">
            Start a focus session
          </p>
          <div className="grid grid-cols-3 gap-1.5">
            {FOCUS_PRESETS.map((minutes) => (
              <button
                key={minutes}
                type="button"
                className={cx(
                  'flex h-14 flex-col items-center justify-center rounded-[12px] text-[var(--color-chrome-text)] transition-colors duration-200 hover:bg-[var(--color-chrome-hover)]',
                  minutes === 25 && 'bg-[var(--color-chrome-hover)]',
                )}
                onClick={() => start(minutes)}
              >
                <span className="text-[17px] font-bold tabular-nums">{minutes}</span>
                <span className="text-[11.5px] text-[var(--color-chrome-muted)]">min</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
