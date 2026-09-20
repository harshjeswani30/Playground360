'use client';

import { useEffect, useState } from 'react';
import type { ServerMessage } from '@playground/shared';
import { MicIcon, VideoIcon } from '@/components/ui/icons';

/**
 * The camera/microphone request prompt (§15).
 *
 * This is the security-critical piece: a host can *ask* a participant to enable
 * a device, but the browser permission model — and this prompt — mean nothing
 * is ever turned on without the participant's explicit click. There is no code
 * path here that calls getUserMedia on the host's behalf; accepting only tells
 * the host the answer and lets the participant's own media controls take over.
 */
export function MediaRequestPrompt({
  request,
  onAccept,
  onDecline,
}: {
  request: Extract<ServerMessage, { t: 'media:request' }>;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const [remaining, setRemaining] = useState(() =>
    Math.max(0, Math.round((request.expiresAt - Date.now()) / 1000)),
  );

  useEffect(() => {
    const timer = setInterval(() => {
      setRemaining(Math.max(0, Math.round((request.expiresAt - Date.now()) / 1000)));
    }, 1000);
    return () => clearInterval(timer);
  }, [request.expiresAt]);

  const isVideo = request.kind === 'video';

  return (
    <div className="overlay top-1/2 left-1/2 z-[70] w-full max-w-sm -translate-x-1/2 -translate-y-1/2">
      <div className="panel animate-pop p-5">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]">
            {isVideo ? <VideoIcon size={20} /> : <MicIcon size={20} />}
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">
              {request.fromName} asked you to turn on your {isVideo ? 'camera' : 'microphone'}
            </h2>
            {request.reason ? (
              <p className="mt-1 text-sm leading-relaxed text-[var(--color-ink-soft)]">
                “{request.reason}”
              </p>
            ) : null}
            <p className="mt-2 text-xs text-[var(--color-ink-faint)]">
              Only you can turn it on. Your browser will still ask for permission.
              {remaining > 0 ? ` · ${remaining}s` : ''}
            </p>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onDecline}>
            Not now
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={onAccept} data-autofocus>
            Turn {isVideo ? 'camera' : 'microphone'} on
          </button>
        </div>
      </div>
    </div>
  );
}
