'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Tooltip } from '@/components/ui/primitives';
import { CheckIcon, GridIcon, cx } from '@/components/ui/icons';

/**
 * Canvas grid picker: plain paper, dotted grid or graph paper.
 *
 * The choice is personal — each person picks the paper they think best on —
 * so it lives in this browser's storage, per playground, rather than in the
 * playground's shared settings. Until someone picks, the playground's own
 * settings decide what they see.
 */

export type CanvasGrid = 'plain' | 'dots' | 'graph';

type CanvasBackground = 'CREAM_PAPER' | 'PLAIN' | 'GRID' | 'DOTS' | 'RULED';

const GRIDS: CanvasGrid[] = ['plain', 'dots', 'graph'];
const storageKey = (playgroundId: string) => `playground:${playgroundId}:canvas-grid`;

function gridFromSettings(background: CanvasBackground, gridEnabled: boolean): CanvasGrid {
  if (background === 'DOTS') return 'dots';
  if (background === 'GRID' || gridEnabled) return 'graph';
  return 'plain';
}

/**
 * The grid this person sees, and what the canvas renderer needs to draw it.
 * `background` and `gridEnabled` drop straight into `useCanvasController`.
 */
export function useCanvasGrid(
  playgroundId: string,
  settings: { background: CanvasBackground; gridEnabled: boolean },
) {
  const fallback = gridFromSettings(settings.background, settings.gridEnabled);
  const [chosen, setChosen] = useState<CanvasGrid | null>(null);

  // Read after mount: storage does not exist during server rendering, and
  // reading it in the initial state would make the first render mismatch.
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(storageKey(playgroundId));
      setChosen(GRIDS.includes(stored as CanvasGrid) ? (stored as CanvasGrid) : null);
    } catch {
      // Storage can be blocked (private mode, policy); the fallback still works.
    }
  }, [playgroundId]);

  const grid = chosen ?? fallback;

  const setGrid = useCallback(
    (next: CanvasGrid) => {
      setChosen(next);
      try {
        window.localStorage.setItem(storageKey(playgroundId), next);
      } catch {
        // Not remembered across visits, but still applied for this one.
      }
    },
    [playgroundId],
  );

  // Plain keeps the playground's own paper tone (cream or plain white).
  const plainBackground: CanvasBackground = settings.background === 'PLAIN' ? 'PLAIN' : 'CREAM_PAPER';
  const background: CanvasBackground = grid === 'dots' ? 'DOTS' : grid === 'graph' ? 'GRID' : plainBackground;

  return { grid, setGrid, background, gridEnabled: false };
}

// ---------------------------------------------------------------------------
// Picker
// ---------------------------------------------------------------------------

const PAPER = '#f7f1e3';
const INK = '120 104 80';

/** Miniature of each paper, drawn with CSS so it matches the canvas at a glance. */
const PREVIEW: Record<CanvasGrid, CSSProperties> = {
  plain: { backgroundColor: PAPER },
  dots: {
    backgroundColor: PAPER,
    backgroundImage: `radial-gradient(circle, rgb(${INK} / 0.55) 1px, transparent 1.4px)`,
    backgroundSize: '9px 9px',
    backgroundPosition: '4px 4px',
  },
  graph: {
    backgroundColor: PAPER,
    backgroundImage: [
      `linear-gradient(rgb(${INK} / 0.34) 1px, transparent 1px)`,
      `linear-gradient(90deg, rgb(${INK} / 0.34) 1px, transparent 1px)`,
      `linear-gradient(rgb(${INK} / 0.16) 1px, transparent 1px)`,
      `linear-gradient(90deg, rgb(${INK} / 0.16) 1px, transparent 1px)`,
    ].join(', '),
    backgroundSize: '35px 35px, 35px 35px, 7px 7px, 7px 7px',
    backgroundPosition: '3px 3px',
  },
};

const LABEL: Record<CanvasGrid, string> = { plain: 'Plain', dots: 'Dots', graph: 'Graph' };

export function GridPicker({ grid, onChange }: { grid: CanvasGrid; onChange: (grid: CanvasGrid) => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Partial<Record<CanvasGrid, HTMLButtonElement | null>>>({});

  useEffect(() => {
    if (!open) return;

    // Move focus into the panel so arrow keys work straight away.
    optionRefs.current[grid]?.focus();

    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Captured and stopped so the canvas does not also treat Escape as
      // "clear selection" while the panel is what the person is looking at.
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
    // Focus only when the panel opens, not on every selection change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const moveSelection = (step: number) => {
    const next = GRIDS[(GRIDS.indexOf(grid) + step + GRIDS.length) % GRIDS.length]!;
    onChange(next);
    optionRefs.current[next]?.focus();
  };

  return (
    <div ref={rootRef} className="relative flex">
      <Tooltip label="Canvas grid" side="top">
        <button
          ref={buttonRef}
          type="button"
          className="tool-button"
          data-active={open}
          aria-label={`Canvas grid: ${LABEL[grid]}`}
          aria-haspopup="true"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <GridIcon size={16} />
        </button>
      </Tooltip>

      {open ? (
        <div
          className="menu animate-in absolute right-0 bottom-[calc(100%+0.75rem)] z-[70] w-max min-w-0 p-3"
          role="dialog"
          aria-label="Canvas grid"
        >
          <p className="mb-2.5 px-0.5 text-[11px] font-semibold tracking-[0.08em] text-[var(--color-chrome-muted)] uppercase">
            Canvas grid
          </p>

          <div
            role="radiogroup"
            aria-label="Canvas grid"
            className="flex gap-2"
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                event.preventDefault();
                moveSelection(1);
              } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                event.preventDefault();
                moveSelection(-1);
              } else if (event.key === 'Enter') {
                event.preventDefault();
                setOpen(false);
                buttonRef.current?.focus();
              }
            }}
          >
            {GRIDS.map((option) => {
              const selected = option === grid;
              return (
                <button
                  key={option}
                  ref={(element) => {
                    optionRefs.current[option] = element;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => onChange(option)}
                  className="group flex flex-col items-center gap-1.5 rounded-[10px] p-1 outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                >
                  <span
                    className={cx(
                      'relative block h-14 w-[4.5rem] overflow-hidden rounded-[8px] transition-[box-shadow,transform] duration-150',
                      'shadow-[inset_0_0_0_1px_rgb(0_0_0/0.06)] group-hover:-translate-y-px',
                      selected
                        ? 'ring-2 ring-[var(--color-accent)] ring-offset-2 ring-offset-[var(--color-chrome-raised)]'
                        : 'ring-1 ring-[var(--color-chrome-border)] group-hover:ring-[var(--color-chrome-muted)]',
                    )}
                    style={PREVIEW[option]}
                    aria-hidden="true"
                  >
                    {selected ? (
                      <span className="absolute top-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-[var(--color-accent)] text-white shadow-sm">
                        <CheckIcon size={10} />
                      </span>
                    ) : null}
                  </span>
                  <span
                    className={cx(
                      'text-[12px] font-medium transition-colors',
                      selected
                        ? 'text-[var(--color-chrome-text)]'
                        : 'text-[var(--color-chrome-muted)] group-hover:text-[var(--color-chrome-text)]',
                    )}
                  >
                    {LABEL[option]}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
