'use client';

import { Tooltip } from '@/components/ui/primitives';
import {
  FitIcon,
  MinusIcon,
  PlusIcon,
} from '@/components/ui/icons';
import { GridPicker, type CanvasGrid } from './grid-picker';

/**
 * Zoom controls, bottom-right (§8).
 *
 * Undo/redo used to live beside them; those now sit on the history chip
 * under the tool palette, where the sections they undo are.
 *
 * Viewport-anchored like every other overlay, so it never drifts when the
 * canvas is panned.
 */
export function ZoomControls({
  zoom,
  onZoomIn,
  onZoomOut,
  onZoomToFit,
  onResetZoom,
  grid,
  onGridChange,
}: {
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomToFit: () => void;
  onResetZoom: () => void;
  grid: CanvasGrid;
  onGridChange: (grid: CanvasGrid) => void;
}) {
  return (
    <div className="overlay right-3 bottom-3 flex items-center gap-2">
      <div className="toolbar">
        <GridPicker grid={grid} onChange={onGridChange} />

        <div className="toolbar-divider" />

        <Tooltip label="Zoom out">
          <button type="button" className="tool-button" onClick={onZoomOut} aria-label="Zoom out">
            <MinusIcon size={16} />
          </button>
        </Tooltip>

        <Tooltip label="Reset to 100%">
          <button
            type="button"
            onClick={onResetZoom}
            className="min-w-[3.25rem] rounded-md px-1 py-1 text-center text-[13px] font-medium text-[var(--color-chrome-text)] tabular-nums transition-colors hover:bg-[var(--color-chrome-hover)]"
            aria-label={`Zoom ${Math.round(zoom * 100)} percent, click to reset`}
          >
            {Math.round(zoom * 100)}%
          </button>
        </Tooltip>

        <Tooltip label="Zoom in">
          <button type="button" className="tool-button" onClick={onZoomIn} aria-label="Zoom in">
            <PlusIcon size={16} />
          </button>
        </Tooltip>

        <div className="toolbar-divider" />

        <Tooltip label="Zoom to fit" shortcut="⇧1">
          <button type="button" className="tool-button" onClick={onZoomToFit} aria-label="Zoom to fit">
            <FitIcon size={16} />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
