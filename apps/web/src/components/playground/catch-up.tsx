'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { CanvasObject, Rect } from '@playground/shared';
import type { ViewportState } from '@playground/canvas';
import { useToast } from '@/components/ui/primitives';
import { ChevronRightIcon, CloseIcon } from '@/components/ui/icons';
import type { FrameSummary } from './use-canvas-controller';

/**
 * "Since your last visit" (v2).
 *
 * Canvas edits are not written to the activity log, but every object in the
 * shared document already records who last changed it and when. On opening a
 * board we compare that against the time of this viewer's previous visit
 * (kept in this browser), group other people's changes by person and space,
 * and offer a short guided tour that flies to each one.
 */

interface Member {
  id: string;
  name: string;
  color: string;
}

interface CatchUpItem {
  key: string;
  actorId: string;
  actorName: string;
  actorColor: string;
  summary: string;
  where: string | null;
  latest: number;
  rect: Rect;
}

const MAX_ITEMS = 6;

export function CatchUp({
  playgroundId,
  viewerId,
  members,
  ready,
  frames,
  getObjects,
  getViewport,
  flyToRect,
  tourActiveChange,
}: {
  playgroundId: string;
  viewerId: string;
  members: Member[];
  /** True once the document has synced, so the comparison sees real data. */
  ready: boolean;
  frames: FrameSummary[];
  getObjects: () => CanvasObject[];
  getViewport: () => ViewportState;
  flyToRect: (rect: Rect, options?: { padding?: number; maxZoom?: number }) => void;
  /** Lets the shell move other top-centre chrome out of the tour's way. */
  tourActiveChange?: (active: boolean) => void;
}) {
  const toast = useToast();
  const [items, setItems] = useState<CatchUpItem[] | null>(null);
  const [step, setStep] = useState<number | null>(null);
  const computedRef = useRef(false);
  const ringRef = useRef<HTMLDivElement>(null);

  // The canvas API hands back fresh functions on every render; effects read
  // the latest ones through this ref instead of re-running on each render.
  const latest = useRef({ getObjects, frames, members, getViewport, flyToRect });
  latest.current = { getObjects, frames, members, getViewport, flyToRect };

  // Compare once per page load, shortly after the document has synced.
  useEffect(() => {
    if (!ready || computedRef.current) return;
    const timer = window.setTimeout(() => {
      computedRef.current = true;
      const storageKey = `playground.lastVisit.${playgroundId}.${viewerId}`;
      let lastVisit = 0;
      try {
        lastVisit = Number(window.localStorage.getItem(storageKey) ?? 0) || 0;
        window.localStorage.setItem(storageKey, String(Date.now()));
      } catch {
        // No storage: nothing to compare against, and nothing to show.
      }
      const { getObjects: read, frames: spaces, members: people } = latest.current;
      setItems(lastVisit ? summarise(read(), spaces, people, viewerId, lastVisit) : []);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [ready, playgroundId, viewerId]);

  const current = step !== null && items ? items[step] : null;

  useEffect(() => {
    tourActiveChange?.(current !== null);
  }, [current, tourActiveChange]);

  // Fly to the current item whenever the step changes.
  useEffect(() => {
    if (current) latest.current.flyToRect(current.rect, { padding: 140, maxZoom: 1.2 });
  }, [current]);

  // Keep the highlight ring glued to the item while the camera moves.
  useEffect(() => {
    if (!current) return;
    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const ring = ringRef.current;
      if (!ring) return;
      const viewport = latest.current.getViewport();
      const pad = 10;
      ring.style.left = `${(current.rect.x - viewport.x) * viewport.zoom - pad}px`;
      ring.style.top = `${(current.rect.y - viewport.y) * viewport.zoom - pad}px`;
      ring.style.width = `${current.rect.width * viewport.zoom + pad * 2}px`;
      ring.style.height = `${current.rect.height * viewport.zoom + pad * 2}px`;
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [current]);

  useEffect(() => {
    if (step === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setStep(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [step]);

  const actors = useMemo(() => {
    const seen = new Map<string, CatchUpItem>();
    for (const item of items ?? []) if (!seen.has(item.actorId)) seen.set(item.actorId, item);
    return [...seen.values()].slice(0, 3);
  }, [items]);

  if (!items || items.length === 0) return null;

  const finish = () => {
    setStep(null);
    setItems([]);
    toast.success('You are all caught up.');
  };

  const total = items.length;

  return (
    <>
      {step === null ? (
        <button
          type="button"
          className="glass flex h-11 items-center gap-2.5 pr-3 pl-2 text-[13.5px] font-semibold text-[var(--color-chrome-text)] transition-colors duration-200 hover:bg-white"
          onClick={() => setStep(0)}
        >
          <span className="flex">
            {actors.map((actor, index) => (
              <Initials
                key={actor.actorId}
                name={actor.actorName}
                color={actor.actorColor}
                className={index > 0 ? '-ml-2' : ''}
              />
            ))}
          </span>
          {total} {total === 1 ? 'update' : 'updates'} since your last visit
          <ChevronRightIcon size={14} />
        </button>
      ) : null}

      {current ? (
        <>
          <div ref={ringRef} className="catchup-ring" aria-hidden />
          <div
            role="dialog"
            aria-label="Catch up"
            className="panel-chrome animate-in fixed top-[76px] left-1/2 z-[45] w-[min(400px,calc(100vw-24px))] -translate-x-1/2 p-4 max-[1180px]:top-[128px]"
          >
            <div className="flex items-start gap-3">
              <Initials name={current.actorName} color={current.actorColor} size={36} />
              <div className="min-w-0 flex-1">
                <p className="text-[15px] leading-snug font-semibold text-[var(--color-chrome-text)]">
                  {current.summary}
                </p>
                <p className="mt-0.5 text-[13px] text-[var(--color-chrome-muted)]">
                  {relativeTime(current.latest)}
                  {current.where ? ` in ${current.where}` : ''}
                </p>
              </div>
              <button
                type="button"
                className="grid h-8 w-8 place-items-center rounded-[10px] text-[var(--color-chrome-muted)] transition-colors duration-200 hover:bg-[var(--color-chrome-hover)] hover:text-[var(--color-chrome-text)]"
                onClick={() => setStep(null)}
                aria-label="Close catch up"
              >
                <CloseIcon size={14} />
              </button>
            </div>
            <div className="mt-4 flex items-center gap-2">
              <span className="text-[13px] text-[var(--color-chrome-muted)] tabular-nums">
                {step! + 1} of {total}
              </span>
              <span className="flex-1" />
              <button
                type="button"
                className="h-9 rounded-[11px] px-3 text-[13.5px] font-semibold text-[var(--color-chrome-text)] transition-colors duration-200 hover:bg-[var(--color-chrome-hover)] disabled:opacity-40"
                disabled={step === 0}
                onClick={() => setStep((value) => Math.max(0, (value ?? 0) - 1))}
              >
                Back
              </button>
              <button
                type="button"
                className="btn-ink !h-9 !rounded-[11px] !px-4 !text-[13.5px]"
                onClick={() => (step! + 1 >= total ? finish() : setStep(step! + 1))}
              >
                {step! + 1 >= total ? 'Done' : 'Next'}
              </button>
            </div>
          </div>
        </>
      ) : null}
    </>
  );
}

function Initials({
  name,
  color,
  size = 24,
  className = '',
}: {
  name: string;
  color: string;
  size?: number;
  className?: string;
}) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('');
  return (
    <span
      className={`grid flex-none place-items-center rounded-full font-bold text-white ring-2 ring-white ${className}`}
      style={{ width: size, height: size, backgroundColor: color, fontSize: size * 0.4 }}
      aria-hidden
    >
      {initials || '?'}
    </span>
  );
}

/**
 * Groups other people's changes since `lastVisit` by person and space.
 *
 * Uses `updatedBy`/`updatedAt`, which a later edit overwrites — so this shows
 * who touched what last, which is what someone catching up needs.
 */
function summarise(
  objects: readonly CanvasObject[],
  frames: readonly FrameSummary[],
  members: readonly Member[],
  viewerId: string,
  lastVisit: number,
): CatchUpItem[] {
  const memberById = new Map(members.map((member) => [member.id, member]));
  const groups = new Map<
    string,
    { actorId: string; frame: FrameSummary | null; objects: CanvasObject[]; created: number; notes: number }
  >();

  for (const object of objects) {
    if (object.deleted || object.hidden) continue;
    if (!object.updatedBy || object.updatedBy === viewerId) continue;
    if (!(object.updatedAt > lastVisit)) continue;

    const centreX = object.x + object.width / 2;
    const centreY = object.y + object.height / 2;
    const frame =
      object.type === 'frame'
        ? (frames.find((candidate) => candidate.id === object.id) ?? null)
        : (frames.find(
            (candidate) =>
              centreX >= candidate.x &&
              centreX <= candidate.x + candidate.width &&
              centreY >= candidate.y &&
              centreY <= candidate.y + candidate.height,
          ) ?? null);

    const key = `${object.updatedBy}|${frame?.id ?? 'loose'}`;
    const group = groups.get(key) ?? {
      actorId: object.updatedBy,
      frame,
      objects: [],
      created: 0,
      notes: 0,
    };
    group.objects.push(object);
    if (object.createdAt > lastVisit) group.created += 1;
    if (object.type === 'sticky') group.notes += 1;
    groups.set(key, group);
  }

  return [...groups.entries()]
    .map(([key, group]) => {
      const member = memberById.get(group.actorId);
      const name = member?.name ?? 'A collaborator';
      const count = group.objects.length;
      const noun =
        group.notes === count ? (count === 1 ? 'note' : 'notes') : count === 1 ? 'item' : 'items';
      const verb =
        group.created === count ? 'added' : group.created === 0 ? 'edited' : 'added and edited';
      const firstName = name.split(/\s+/)[0] ?? name;

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let latest = 0;
      for (const object of group.objects) {
        minX = Math.min(minX, object.x);
        minY = Math.min(minY, object.y);
        maxX = Math.max(maxX, object.x + object.width);
        maxY = Math.max(maxY, object.y + object.height);
        latest = Math.max(latest, object.updatedAt);
      }

      return {
        key,
        actorId: group.actorId,
        actorName: name,
        actorColor: member?.color ?? '#8a8d95',
        summary: `${firstName} ${verb} ${count} ${noun}`,
        where: group.frame?.name ?? null,
        latest,
        rect: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
      };
    })
    .sort((a, b) => b.latest - a.latest)
    .slice(0, MAX_ITEMS);
}

function relativeTime(timestamp: number): string {
  const minutes = Math.round((Date.now() - timestamp) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(timestamp).toLocaleDateString();
}
