'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Capability } from '@playground/shared';
import type { RealtimeClient } from '@/lib/realtime/client';
import { createAppAction } from '@/lib/actions/apps';
import {
  CodeIcon,
  DocumentIcon,
  FitIcon,
  PresentIcon,
  SheetIcon,
  SlidesIcon,
  UploadIcon,
  UsersIcon,
  cx,
} from '@/components/ui/icons';
import { useToast } from '@/components/ui/primitives';
import type { CanvasApi } from './use-canvas-controller';

/**
 * The command palette (§52).
 *
 * Ctrl/Cmd+K. Every command is gated by capability, so a participant never sees
 * "Make presenter" and a viewer never sees "Create document". Commands act
 * through the same canvas API and realtime client the rest of the UI uses —
 * there is no separate code path a command could drift away from.
 */

interface Command {
  id: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  capability?: Capability;
  run: () => void | Promise<void>;
}

export function CommandPalette({
  open,
  onClose,
  can,
  canvas,
  client,
  playgroundId,
}: {
  open: boolean;
  onClose: () => void;
  can: (capability: Capability) => boolean;
  canvas: CanvasApi;
  client: RealtimeClient | null;
  playgroundId: string;
}) {
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  const createApp = async (kind: 'document' | 'spreadsheet' | 'presentation' | 'code') => {
    const result = await createAppAction(playgroundId, kind);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    canvas.createAppObject(kind, result.data.appId, result.data.title);
    toast.success(`${label(kind)} created`);
  };

  const commands = useMemo<Command[]>(() => {
    const all: Command[] = [
      {
        id: 'doc',
        label: 'Create document',
        hint: 'Collaborative rich text',
        icon: <DocumentIcon size={16} />,
        capability: 'document:create',
        run: () => createApp('document'),
      },
      {
        id: 'sheet',
        label: 'Create spreadsheet',
        hint: 'Cells and formulas',
        icon: <SheetIcon size={16} />,
        capability: 'spreadsheet:create',
        run: () => createApp('spreadsheet'),
      },
      {
        id: 'deck',
        label: 'Create presentation',
        hint: 'Slides',
        icon: <SlidesIcon size={16} />,
        capability: 'presentation:create',
        run: () => createApp('presentation'),
      },
      {
        id: 'code',
        label: 'Create code workspace',
        hint: 'Browser IDE',
        icon: <CodeIcon size={16} />,
        capability: 'code:create',
        run: () => createApp('code'),
      },
      {
        id: 'present',
        label: 'Present myself',
        hint: 'Become the presenter',
        icon: <PresentIcon size={16} />,
        capability: 'presenter:claim',
        run: () => client?.claimPresenter(),
      },
      {
        id: 'follow',
        label: canvas.isFollowing ? 'Stop following presenter' : 'Follow presenter',
        icon: <UsersIcon size={16} />,
        run: () => canvas.setFollowing(!canvas.isFollowing),
      },
      {
        id: 'fit',
        label: 'Zoom to fit',
        hint: '⇧1',
        icon: <FitIcon size={16} />,
        run: () => canvas.zoomToFit(),
      },
      {
        id: 'reset-zoom',
        label: 'Reset zoom to 100%',
        icon: <FitIcon size={16} />,
        run: () => canvas.resetZoom(),
      },
      {
        id: 'invite',
        label: 'Invite people',
        hint: 'Opens the invite panel',
        icon: <UploadIcon size={16} />,
        capability: 'playground:member:invite',
        run: () => toast.success('Open the members panel from the top bar to invite people.'),
      },
    ];

    return all.filter((command) => !command.capability || can(command.capability));
  }, [can, canvas, client, toast, createApp]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter((command) => command.label.toLowerCase().includes(q));
  }, [commands, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open || !mounted) return null;

  const runActive = () => {
    const command = filtered[activeIndex];
    if (!command) return;
    void command.run();
    onClose();
  };

  return createPortal(
    <div className="fixed inset-0 z-[75] flex items-start justify-center px-4 pt-[18vh]">
      <button
        type="button"
        aria-label="Close command palette"
        className="absolute inset-0 bg-[rgb(28_26_24/0.4)] backdrop-blur-[2px]"
        onClick={onClose}
        tabIndex={-1}
      />

      <div className="panel-chrome animate-pop relative w-full max-w-lg overflow-hidden" role="dialog" aria-modal="true">
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Type a command…"
          className="w-full border-b border-[var(--color-chrome-border)] bg-transparent px-4 py-3.5 text-sm text-[var(--color-chrome-text)] outline-none placeholder:text-[var(--color-chrome-muted)]"
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setActiveIndex((index) => Math.min(index + 1, filtered.length - 1));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActiveIndex((index) => Math.max(index - 1, 0));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              runActive();
            } else if (event.key === 'Escape') {
              onClose();
            }
          }}
        />

        <ul className="chrome-scroll max-h-80 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <li className="px-3 py-6 text-center text-sm text-[var(--color-chrome-muted)]">
              No matching commands
            </li>
          ) : (
            filtered.map((command, index) => (
              <li key={command.id}>
                <button
                  type="button"
                  className={cx('menu-item', index === activeIndex && 'bg-[var(--color-chrome-hover)]')}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={runActive}
                >
                  <span className="opacity-80">{command.icon}</span>
                  <span className="flex-1">{command.label}</span>
                  {command.hint ? (
                    <span className="text-[11px] text-[var(--color-chrome-muted)]">{command.hint}</span>
                  ) : null}
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>,
    document.body,
  );
}

function label(kind: string): string {
  return kind === 'code' ? 'Code workspace' : kind.charAt(0).toUpperCase() + kind.slice(1);
}
