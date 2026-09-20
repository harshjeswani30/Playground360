'use client';

import Link from 'next/link';
import type { Capability, PlaygroundRole, PresenterState } from '@playground/shared';
import type { RealtimeClient } from '@/lib/realtime/client';
import type { ConnectionStatus } from '@/lib/realtime/client';
import type { SaveStatus } from '@/lib/realtime/hooks';
import { Dropdown, Tooltip } from '@/components/ui/primitives';
import {
  BroadcastIcon,
  CheckIcon,
  ChevronDownIcon,
  CloudIcon,
  CommandIcon,
  CrownIcon,
  LockIcon,
  LogoMark,
  OfflineIcon,
  PresentIcon,
  cx,
} from '@/components/ui/icons';
import { Spinner } from '@/components/ui/primitives';
import type { PlaygroundMember } from './playground-shell';

/**
 * Which tool palette columns are currently shown on the canvas. Toggled from
 * the Commands dropdown and persisted per browser, because a facilitator who
 * only presents does not need the app columns in the way.
 */
export interface ToolbarColumns {
  /** Column 1 — the eight sections (tools, sticky, shapes, draw, history). */
  tools: boolean;
  /** Column 2 — media: image, video, audio, file, templates. */
  media: boolean;
  /** Column 3 — apps: document, spreadsheet, presentation, code, integrations. */
  apps: boolean;
}

/**
 * The top bar — identity and commands, anchored top-left.
 *
 * Session controls (presenter, editing mode) live in {@link SessionControls},
 * which the shell mounts on the right beside the presence bar, so the two
 * halves of the chrome read as two anchored clusters rather than one long bar.
 */
export function TopBar({
  playground,
  saveStatus,
  connectionStatus,
  toolbarColumns,
  onToolbarColumnsChange,
  onOpenPalette,
}: {
  playground: { id: string; name: string; workspaceId: string; archived: boolean };
  saveStatus: SaveStatus;
  connectionStatus: ConnectionStatus;
  toolbarColumns: ToolbarColumns;
  onToolbarColumnsChange: (patch: Partial<ToolbarColumns>) => void;
  onOpenPalette: () => void;
}) {
  const columnToggle = (key: keyof ToolbarColumns, label: string) => ({
    id: `columns-${key}`,
    label,
    icon: toolbarColumns[key] ? (
      <CheckIcon size={14} />
    ) : (
      <span
        className="h-3.5 w-3.5 rounded-[3px] border border-[var(--color-chrome-border)]"
        aria-hidden
      />
    ),
    onSelect: () => onToolbarColumnsChange({ [key]: !toolbarColumns[key] }),
  });

  return (
    <header className="overlay top-3 left-3 flex items-center gap-2">
      <div className="panel-chrome flex items-center gap-2 px-2.5 py-1.5">
        <Link
          href={`/w/${playground.workspaceId}`}
          className="text-[var(--color-accent)]"
          aria-label="Back to workspace"
        >
          <LogoMark size={18} />
        </Link>

        <span className="max-w-[240px] truncate text-[13px] font-semibold text-[var(--color-chrome-text)]">
          {playground.name}
        </span>

        {playground.archived ? <span className="badge badge-neutral">Archived</span> : null}

        <SaveIndicator status={saveStatus} connection={connectionStatus} />
      </div>

      <Dropdown
        align="start"
        trigger={({ toggle, ref }) => (
          <button
            ref={ref}
            type="button"
            onClick={toggle}
            className="panel-chrome flex items-center gap-1.5 px-2.5 py-1.5 text-[13px] text-[var(--color-chrome-muted)] transition-colors hover:text-[var(--color-chrome-text)]"
          >
            <CommandIcon size={14} />
            {/*
              Labelled, not icon-only. A bare ⌘ glyph means nothing to anyone who
              has not already learned it, and this control is the entry point to
              every action the toolbar does not carry.
            */}
            <span className="hidden sm:inline">Commands</span>
            <ChevronDownIcon size={12} />
          </button>
        )}
        items={[
          columnToggle('tools', 'Tools & sections column'),
          columnToggle('media', 'Media & templates column'),
          columnToggle('apps', 'Apps & integrations column'),
          'separator',
          {
            id: 'all-commands',
            label: 'All commands',
            shortcut: '⌘K',
            icon: <CommandIcon size={14} />,
            onSelect: onOpenPalette,
          },
        ]}
      />
    </header>
  );
}

/**
 * Session controls (§17, §16): who is presenting and who may edit.
 *
 * Rendered by the shell in the right-hand cluster, immediately before the
 * presence bar, so presenter state sits beside the faces it concerns.
 */
export function SessionControls({
  presenter,
  viewer,
  members,
  can,
  client,
  isFollowing,
  onToggleFollow,
}: {
  presenter: PresenterState | null;
  viewer: { id: string; name: string; role: PlaygroundRole };
  members: PlaygroundMember[];
  can: (capability: Capability) => boolean;
  client: RealtimeClient | null;
  isFollowing: boolean;
  onToggleFollow: () => void;
}) {
  const presenterName = presenter?.userId
    ? (members.find((member) => member.id === presenter.userId)?.name ??
      presenter.name ??
      'Someone')
    : null;

  const isPresenting = presenter?.userId === viewer.id;
  const someoneElsePresenting = Boolean(presenter?.userId) && !isPresenting;

  return (
    <>
      {/* Presenter controls (§17) */}
      {can('presenter:grant') ? (
        <Dropdown
          align="end"
          trigger={({ toggle, ref }) => (
            <button
              ref={ref}
              type="button"
              onClick={toggle}
              className={cx(
                'panel-chrome flex items-center gap-1.5 px-2.5 py-1.5 text-[13px] transition-colors',
                presenter?.userId
                  ? 'text-[var(--color-accent)]'
                  : 'text-[var(--color-chrome-muted)] hover:text-[var(--color-chrome-text)]',
              )}
            >
              <PresentIcon size={15} />
              {presenterName ? `${presenterName} presenting` : 'Presenter'}
              <ChevronDownIcon size={13} />
            </button>
          )}
          items={[
            {
              id: 'self',
              label: isPresenting ? 'Stop presenting' : 'Present myself',
              icon: <CrownIcon size={14} />,
              onSelect: () =>
                isPresenting ? client?.releasePresenter() : client?.claimPresenter(),
            },
            ...(presenter?.userId && !isPresenting
              ? [
                  {
                    id: 'revoke',
                    label: 'Take back control',
                    icon: <BroadcastIcon size={14} />,
                    onSelect: () => client?.revokePresenter(),
                  } as const,
                ]
              : []),
            'separator' as const,
            ...members
              .filter((member) => member.id !== viewer.id)
              .slice(0, 12)
              .map((member) => ({
                id: member.id,
                label: `Make ${member.name} presenter`,
                onSelect: () => client?.grantPresenter(member.id),
              })),
            'separator' as const,
            {
              id: 'follow-all',
              label: presenter?.followEnforced
                ? 'Stop making everyone follow'
                : 'Make everyone follow',
              icon: <BroadcastIcon size={14} />,
              disabled: !can('follow:enforce') || !presenter?.userId,
              onSelect: () => client?.enforceFollow(!presenter?.followEnforced),
            },
          ]}
        />
      ) : null}

      {/* Following toggle for non-presenters (§18) */}
      {someoneElsePresenting ? (
        <button
          type="button"
          onClick={onToggleFollow}
          className={cx(
            'panel-chrome flex items-center gap-1.5 px-2.5 py-1.5 text-[13px] transition-colors',
            isFollowing
              ? 'text-[var(--color-accent)]'
              : 'text-[var(--color-chrome-muted)] hover:text-[var(--color-chrome-text)]',
          )}
          aria-pressed={isFollowing}
        >
          <BroadcastIcon size={15} />
          {isFollowing ? `Following ${presenterName}` : `Follow ${presenterName}`}
        </button>
      ) : null}

      {/* Editing mode (§16) */}
      {can('playground:settings:manage') ? (
        <Dropdown
          align="end"
          trigger={({ toggle, ref }) => (
            <button
              ref={ref}
              type="button"
              onClick={toggle}
              className="panel-chrome flex items-center gap-1.5 px-2.5 py-1.5 text-[13px] text-[var(--color-chrome-muted)] transition-colors hover:text-[var(--color-chrome-text)]"
            >
              <LockIcon size={14} />
              Editing
              <ChevronDownIcon size={13} />
            </button>
          )}
          items={[
            {
              id: 'open',
              label: 'Everyone can edit',
              icon: client?.currentEditingMode === 'OPEN' ? <CheckIcon size={14} /> : undefined,
              onSelect: () => client?.setEditingMode('OPEN'),
            },
            {
              id: 'restricted',
              label: 'Only hosts and the presenter',
              icon:
                client?.currentEditingMode === 'RESTRICTED' ? <CheckIcon size={14} /> : undefined,
              onSelect: () => client?.setEditingMode('RESTRICTED'),
            },
            {
              id: 'locked',
              label: 'Locked — host only',
              icon: client?.currentEditingMode === 'LOCKED' ? <CheckIcon size={14} /> : undefined,
              onSelect: () => client?.setEditingMode('LOCKED'),
            },
          ]}
        />
      ) : null}
    </>
  );
}

/**
 * The save indicator (§55).
 *
 * Reports the *connection* honestly: "Offline" means edits are held locally and
 * will sync, not that they are lost. Saying "Saved" while disconnected would be
 * a lie the CRDT does not require us to tell.
 */
function SaveIndicator({
  status,
  connection,
}: {
  status: SaveStatus;
  connection: ConnectionStatus;
}) {
  if (connection === 'evicted') {
    return (
      <span className="flex items-center gap-1 text-[11px] text-[var(--color-danger)]">
        <OfflineIcon size={12} /> Removed
      </span>
    );
  }

  switch (status) {
    case 'saving':
      return (
        <span className="flex items-center gap-1 text-[11px] text-[var(--color-chrome-muted)]">
          <Spinner size={11} /> Saving…
        </span>
      );
    case 'reconnecting':
      return (
        <span className="flex items-center gap-1 text-[11px] text-[var(--color-warning)]">
          <Spinner size={11} /> Reconnecting…
        </span>
      );
    case 'offline':
      return (
        <span className="flex items-center gap-1 text-[11px] text-[var(--color-warning)]">
          <OfflineIcon size={12} /> Offline — changes are kept and will sync
        </span>
      );
    default:
      return (
        <span className="flex items-center gap-1 text-[11px] text-[var(--color-chrome-muted)]">
          <CloudIcon size={12} /> Saved
        </span>
      );
  }
}
