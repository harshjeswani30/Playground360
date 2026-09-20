'use client';

import { useEffect, useState } from 'react';
import { renderEventMessage, relativeTime, type ActivityEvent } from '@playground/shared';
import { Avatar } from '@/components/ui/primitives';

/** How long one event stays on screen. */
const DISPLAY_MS = 1500;

/**
 * The live activity feed (§27).
 *
 * A compact stack of recent events. It is deliberately low-contrast and small —
 * the spec is explicit that it must not be visually distracting, so it sits at
 * the edge and never grabs focus.
 *
 * Timing is tuned for "notice, then get out of the way":
 *
 *   • **No entrance animation.** Events used to slide in over 260ms, which
 *     meant the confirmation of what you just did arrived noticeably after you
 *     did it. The point of this feed is instant acknowledgement, so it appears
 *     on the frame the event arrives.
 *   • **1.5s dwell, not 6s.** Long enough to read one short line, short enough
 *     that the corner stays clear.
 *
 * Anchored just above the bottom-left control cluster rather than on the
 * bottom edge itself: those controls are the ones a participant reaches for
 * without looking, and a notification must never sit over them.
 */
export function ActivityFeed({ events }: { events: ActivityEvent[] }) {
  const [visible, setVisible] = useState<{ event: ActivityEvent; shownAt: number }[]>([]);

  useEffect(() => {
    if (events.length === 0) return;

    const latest = events[events.length - 1]!;
    setVisible((current) => {
      if (current.some((item) => item.event.id === latest.id)) return current;
      return [...current, { event: latest, shownAt: Date.now() }].slice(-4);
    });

    const timer = setTimeout(() => {
      setVisible((current) => current.filter((item) => item.event.id !== latest.id));
    }, DISPLAY_MS);

    return () => clearTimeout(timer);
  }, [events]);

  if (visible.length === 0) return null;

  return (
    <div
      // 4.5rem clears the bottom-left control row (which ends 44px up) with
      // room to spare, so a newly arrived event never lands on a button.
      className="overlay bottom-[4.5rem] left-3 flex max-w-xs flex-col gap-1.5"
      aria-live="polite"
      aria-label="Activity"
    >
      {visible.map(({ event }) => (
        <div
          key={event.id}
          // No animation class: the item must be readable on the frame it
          // arrives, not 260ms later.
          className="panel-chrome flex items-center gap-2 px-2.5 py-1.5 text-[12px]"
        >
          {event.actor ? (
            <Avatar name={event.actor.name} color={event.actor.color ?? undefined} size={18} />
          ) : (
            <span className="h-[18px] w-[18px] shrink-0 rounded-full bg-[var(--color-chrome-hover)]" />
          )}
          <span className="min-w-0 flex-1 truncate text-[var(--color-chrome-text)]">
            {renderEventMessage(event)}
          </span>
          <span className="shrink-0 text-[10px] text-[var(--color-chrome-muted)]">
            {relativeTime(event.occurredAt)}
          </span>
        </div>
      ))}
    </div>
  );
}
