'use client';

import { Tooltip } from '@/components/ui/primitives';
import {
  FitIcon,
  MinusIcon,
  PlusIcon,
} from '@/components/ui/icons';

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
}: {
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomToFit: () => void;
  onResetZoom: () => void;
}) {
  return (
    <div className="overlay right-3 bottom-4 flex items-center gap-2 max-[1180px]:bottom-[100px] max-[760px]:hidden">
      <div className="toolbar">
        <Tooltip label="Zoom out" side="top">
          <button type="button" className="tool-button" onClick={onZoomOut} aria-label="Zoom out">
            <MinusIcon size={16} />
          </button>
        </Tooltip>

        <Tooltip label="Reset to 100%" side="top">
          <button
            type="button"
            onClick={onResetZoom}
            className="min-w-[3.25rem] rounded-md px-1 py-1 text-center text-[13px] font-medium text-[var(--color-chrome-text)] tabular-nums transition-colors hover:bg-[var(--color-chrome-hover)]"
            aria-label={`Zoom ${Math.round(zoom * 100)} percent, click to reset`}
          >
            {Math.round(zoom * 100)}%
          </button>
        </Tooltip>

        <Tooltip label="Zoom in" side="top">
          <button type="button" className="tool-button" onClick={onZoomIn} aria-label="Zoom in">
            <PlusIcon size={16} />
          </button>
        </Tooltip>

        <div className="toolbar-divider" />

        <Tooltip label="Zoom to fit" shortcut="⇧1" side="top">
          <button type="button" className="tool-button" onClick={onZoomToFit} aria-label="Zoom to fit">
            <FitIcon size={16} />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
