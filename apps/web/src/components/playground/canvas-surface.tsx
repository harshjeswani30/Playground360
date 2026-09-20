'use client';

import type { RefObject } from 'react';

/**
 * The canvas surface.
 *
 * A single `<canvas>` filling the viewport. Everything visual on the playground
 * is painted here by the controller's render loop; React never touches it after
 * mount, which is what keeps a 60 Hz drag off the reconciliation path.
 */
export function CanvasSurface({
  canvasRef,
  containerRef,
  readOnly,
}: {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  containerRef: RefObject<HTMLDivElement | null>;
  readOnly: boolean;
}) {
  return (
    <div ref={containerRef} className="absolute inset-0">
      <canvas
        ref={canvasRef}
        className="block h-full w-full touch-none select-none"
        // The canvas is an interactive surface, not an image; screen-reader
        // users get the object list through the (future) outline panel.
        role="application"
        aria-label="Playground canvas"
        tabIndex={0}
      />

      {readOnly ? (
        <div className="overlay top-16 left-1/2 -translate-x-1/2">
          <div className="panel-chrome px-3 py-1.5 text-xs text-[var(--color-chrome-muted)]">
            View only — you cannot edit this playground right now.
          </div>
        </div>
      ) : null}
    </div>
  );
}
