'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ExternalResourceObject } from '@playground/shared';
import { resolveLaunchAction, syncResourceAction } from '@/lib/actions/integrations';
import { LinkIcon } from '@/components/ui/icons';
import { Tooltip, useToast } from '@/components/ui/primitives';

/**
 * A third-party resource, open inside the Playground.
 *
 * Two honest behaviours, chosen by what the provider actually permits:
 *
 *   • **A provider that serves an embeddable view** (Figma, Canva, Box, a
 *     Drive preview) is framed here, read-only. The frame is sandboxed and the
 *     footnote says it is a preview — because it is one.
 *
 *   • **Everything else opens in the real application.** Nothing is simulated:
 *     Word opens in Word, a GitHub repository opens on github.com. The window
 *     then explains *why* rather than leaving the user hunting for an editor
 *     that was never going to appear.
 *
 * No path here pretends a restricted provider is embeddable. If a provider's
 * own `X-Frame-Options` refuses the frame, the Open button still works.
 */
export function ExternalResourceWindow({
  object,
  onClose,
  onMetaChanged,
}: {
  object: ExternalResourceObject;
  onClose: () => void;
  /** Lets the canvas card pick up a refreshed title or stale flag. */
  onMetaChanged?: (
    resourceId: string,
    patch: Partial<Pick<ExternalResourceObject, 'name' | 'ownerName' | 'stale'>>,
  ) => void;
}) {
  const toast = useToast();
  const [position, setPosition] = useState(() => ({ x: 96, y: 76 }));
  const [size, setSize] = useState(() => ({ width: 760, height: 540 }));
  const [collapsed, setCollapsed] = useState(false);
  const [busy, setBusy] = useState<'open' | 'sync' | null>(null);
  const [showFrame, setShowFrame] = useState(Boolean(object.embedUrl));

  const dragRef = useRef<{ dx: number; dy: number } | null>(null);
  const resizeRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      if (dragRef.current) {
        setPosition({
          x: Math.max(0, event.clientX - dragRef.current.dx),
          y: Math.max(0, event.clientY - dragRef.current.dy),
        });
        return;
      }
      if (resizeRef.current) {
        const start = resizeRef.current;
        setSize({
          width: Math.max(380, start.w + (event.clientX - start.x)),
          height: Math.max(300, start.h + (event.clientY - start.y)),
        });
      }
    };

    const onUp = () => {
      dragRef.current = null;
      resizeRef.current = null;
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  const open = useCallback(async () => {
    setBusy('open');
    const result = await resolveLaunchAction(object.resourceId);
    setBusy(null);

    if (!result.ok) {
      toast.error(result.error);
      return;
    }

    // The plan comes from the provider's own capability declaration, so a
    // provider that cannot be framed is never framed.
    if (result.data.requiresNavigation) {
      window.open(result.data.url, '_blank', 'noopener,noreferrer');
      if (result.data.note) toast.success(result.data.note);
    } else {
      setShowFrame(true);
    }
  }, [object.resourceId, toast]);

  const sync = useCallback(async () => {
    setBusy('sync');
    const result = await syncResourceAction(object.resourceId);
    setBusy(null);

    if (!result.ok) {
      toast.error(result.error);
      return;
    }

    onMetaChanged?.(object.resourceId, {
      name: result.data.name,
      ownerName: result.data.ownerName,
      stale: Boolean(result.data.syncError),
    });
    toast.success(`Updated from ${object.providerName}.`);
  }, [object.providerName, object.resourceId, onMetaChanged, toast]);

  const accent = object.accent ?? '#8a7f6d';
  const framing = showFrame && Boolean(object.embedUrl);

  return (
    <div
      className="fixed z-30 flex flex-col overflow-hidden rounded-xl border border-[var(--color-paper-edge)] bg-[var(--color-paper-raised)] shadow-[var(--shadow-panel)]"
      style={{
        left: position.x,
        top: position.y,
        width: collapsed ? 340 : size.width,
        height: collapsed ? undefined : size.height,
      }}
      role="dialog"
      aria-label={`${object.name} — ${object.providerName}`}
    >
      <header
        className="flex h-[42px] shrink-0 cursor-grab items-center gap-2 border-b border-[var(--color-paper-edge)] bg-[var(--color-paper-sunken)] px-3 active:cursor-grabbing"
        style={{ borderTop: `3px solid ${accent}` }}
        onPointerDown={(event) => {
          dragRef.current = { dx: event.clientX - position.x, dy: event.clientY - position.y };
        }}
      >
        <span className="shrink-0" style={{ color: accent }}>
          <LinkIcon size={15} />
        </span>

        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-[var(--color-ink)]">
            {object.name}
          </p>
          <p className="truncate text-[10px] text-[var(--color-ink-faint)]">
            {object.providerName}
            {object.ownerName ? ` · ${object.ownerName}` : ''}
            {object.stale ? ' · not synced' : ''}
          </p>
        </div>

        <Tooltip label={busy === 'sync' ? 'Refreshing…' : 'Refresh from provider'}>
          <button
            type="button"
            className="rounded p-1 text-[var(--color-ink-soft)] hover:bg-[rgb(0_0_0/0.06)]"
            onClick={() => void sync()}
            disabled={busy !== null}
            aria-label="Refresh from provider"
          >
            <span className="block text-[13px] leading-none">⟳</span>
          </button>
        </Tooltip>

        <Tooltip label={collapsed ? 'Expand' : 'Collapse'}>
          <button
            type="button"
            className="rounded p-1 text-[var(--color-ink-soft)] hover:bg-[rgb(0_0_0/0.06)]"
            onClick={() => setCollapsed((value) => !value)}
            aria-label={collapsed ? 'Expand' : 'Collapse'}
          >
            <span className="block text-[13px] leading-none">{collapsed ? '▢' : '—'}</span>
          </button>
        </Tooltip>

        <Tooltip label="Close">
          <button
            type="button"
            className="rounded p-1 text-[var(--color-ink-soft)] hover:bg-[rgb(0_0_0/0.06)]"
            onClick={onClose}
            aria-label="Close"
          >
            <span className="block text-[13px] leading-none">✕</span>
          </button>
        </Tooltip>
      </header>

      {collapsed ? null : (
        <>
          <div className="relative min-h-0 flex-1 bg-[var(--color-paper-sunken)]">
            {framing ? (
              <iframe
                src={object.embedUrl!}
                title={object.name}
                className="h-full w-full border-0"
                // No allow-same-origin: a third-party frame gets no access to
                // this origin's storage or cookies, and no allow-top-navigation
                // so it cannot navigate the Playground away.
                sandbox="allow-scripts allow-popups allow-forms"
                referrerPolicy="no-referrer"
                loading="lazy"
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
                <span
                  className="flex h-12 w-12 items-center justify-center rounded-full text-[20px]"
                  style={{ background: `${accent}1f`, color: accent }}
                >
                  ↗
                </span>

                <p className="text-[13px] font-medium text-[var(--color-ink)]">{object.name}</p>

                <p className="max-w-sm text-[12px] leading-relaxed text-[var(--color-ink-soft)]">
                  {object.embedUrl
                    ? `${object.providerName} serves this as a live preview that can be shown here.`
                    : `${object.providerName} does not allow this to be embedded, so it opens in the real application. You stay signed in as yourself.`}
                </p>

                <button
                  type="button"
                  className="rounded-md bg-[var(--color-accent)] px-3 py-1.5 text-[12px] font-medium text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)] disabled:opacity-60"
                  onClick={() => void open()}
                  disabled={busy !== null}
                >
                  {busy === 'open' ? 'Opening…' : `Open in ${object.providerName}`}
                </button>
              </div>
            )}
          </div>

          <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--color-paper-edge)] bg-[var(--color-paper-sunken)] px-3 py-1.5">
            <span className="text-[10px] text-[var(--color-ink-faint)]">
              {framing
                ? 'Read-only preview. Edits happen in the original application.'
                : 'Reference only — the document lives in your own account.'}
            </span>

            <div className="flex items-center gap-2">
              {object.embedUrl ? (
                <button
                  type="button"
                  className="text-[11px] font-medium text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]"
                  onClick={() => setShowFrame((value) => !value)}
                >
                  {framing ? 'Hide preview' : 'Show preview'}
                </button>
              ) : null}

              <button
                type="button"
                className="text-[11px] font-medium text-[var(--color-accent)] hover:text-[var(--color-accent-hover)]"
                onClick={() => void open()}
              >
                Open ↗
              </button>
            </div>
          </footer>

          <div
            className="absolute right-0 bottom-0 h-4 w-4 cursor-nwse-resize"
            onPointerDown={(event) => {
              resizeRef.current = {
                x: event.clientX,
                y: event.clientY,
                w: size.width,
                h: size.height,
              };
            }}
            aria-hidden
          />
        </>
      )}
    </div>
  );
}
