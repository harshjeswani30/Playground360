'use client';

import { useEffect, useRef, useState } from 'react';
import type { RealtimeClient } from '@/lib/realtime/client';
import { useChat } from '@/lib/realtime/hooks';
import { Avatar, Tooltip } from '@/components/ui/primitives';
import { ChatIcon, CloseIcon, SendIcon, cx } from '@/components/ui/icons';
import { relativeTime } from '@playground/shared';

/**
 * The room chat panel (§13).
 *
 * Opens from the media dock area and floats over the canvas, right-aligned so
 * it never covers the toolbar or the zoom controls. Messages come from the
 * realtime socket; history beyond the session is the transcript viewer's job.
 */
export function ChatPanel({
  client,
  open,
  onClose,
  canChat,
  viewerId,
}: {
  client: RealtimeClient | null;
  open: boolean;
  onClose: () => void;
  canChat: boolean;
  viewerId: string;
}) {
  const messages = useChat(client, 200);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Keep the newest message in view without fighting the user scrolling up.
  const wasAtBottomRef = useRef(true);
  useEffect(() => {
    const element = scrollRef.current;
    if (!element || !wasAtBottomRef.current) return;
    element.scrollTop = element.scrollHeight;
  }, [messages]);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
  }, [open]);

  if (!open) return null;

  const send = () => {
    const body = draft.trim();
    if (!body || !client || !canChat || sending) return;

    setSending(true);
    client.sendChat(body);
    setDraft('');
    // The message comes back through the socket; sending is optimistic-only in
    // that we clear the box immediately, and a failure surfaces as no echo.
    setSending(false);
    wasAtBottomRef.current = true;
  };

  return (
    <div className="overlay top-[76px] right-3 bottom-20 flex w-[min(20rem,calc(100vw-1.5rem))] flex-col">
      <div className="panel-chrome flex min-h-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-[var(--color-chrome-border)] px-4 py-2.5">
          <span className="flex items-center gap-2 text-[13px] font-semibold text-[var(--color-chrome-text)]">
            <ChatIcon size={15} /> Chat
          </span>
          <button
            type="button"
            onClick={onClose}
            className="text-[var(--color-chrome-muted)] transition-colors hover:text-[var(--color-chrome-text)]"
            aria-label="Close chat"
          >
            <CloseIcon size={15} />
          </button>
        </header>

        <div
          ref={scrollRef}
          className="chrome-scroll min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3"
          onScroll={(event) => {
            const element = event.currentTarget;
            wasAtBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
          }}
        >
          {messages.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-[var(--color-chrome-muted)]">
              Messages sent here are visible to everyone in the playground.
            </p>
          ) : (
            messages.map((message) => (
              <div key={message.id} className="flex gap-2.5">
                <Avatar name={message.name} src={message.avatarUrl} color={message.color} size={26} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span
                      className={cx(
                        'truncate text-[12px] font-semibold',
                        message.userId === viewerId ? 'text-[var(--color-accent)]' : 'text-[var(--color-chrome-text)]',
                      )}
                    >
                      {message.name}
                    </span>
                    <span className="shrink-0 text-[10px] text-[var(--color-chrome-muted)]">
                      {relativeTime(message.sentAt)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[13px] leading-relaxed break-words text-[var(--color-chrome-text)]">
                    {message.body}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>

        <footer className="border-t border-[var(--color-chrome-border)] p-2.5">
          <div className="flex items-center gap-2">
            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  send();
                }
                // Chat input must not trigger canvas shortcuts.
                event.stopPropagation();
              }}
              placeholder={canChat ? 'Message everyone…' : 'Chat is off in this playground'}
              disabled={!canChat}
              maxLength={2000}
              className="field field-chrome flex-1"
            />
            <Tooltip label="Send">
              <button
                type="button"
                className="btn btn-primary btn-icon shrink-0"
                onClick={send}
                disabled={!canChat || draft.trim() === ''}
                aria-label="Send message"
              >
                <SendIcon size={15} />
              </button>
            </Tooltip>
          </div>
        </footer>
      </div>
    </div>
  );
}

/** Toolbar button that toggles the chat panel. */
export function ChatToggleButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <Tooltip label="Chat">
      <button
        type="button"
        className="tool-button"
        data-active={open}
        onClick={onToggle}
        aria-label="Toggle chat"
        aria-pressed={open}
      >
        <ChatIcon size={16} />
      </button>
    </Tooltip>
  );
}
