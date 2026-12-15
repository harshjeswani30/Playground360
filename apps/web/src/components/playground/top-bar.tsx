'use client';

import Link from 'next/link';
import type { Capability, PlaygroundRole, PresenterState } from '@playground/shared';
import type { RealtimeClient } from '@/lib/realtime/client';
import type { ConnectionStatus } from '@/lib/realtime/client';
import type { SaveStatus } from '@/lib/realtime/hooks';
import { Dropdown } from '@/components/ui/primitives';
import {
  BroadcastIcon,
  CheckIcon,
  ChevronDownIcon,
  CommandIcon,
  CrownIcon,
  HistoryIcon,
  HomeIcon,
  LockIcon,
  OfflineIcon,
  PresentIcon,
  cx,
} from '@/components/ui/icons';
import { Spinner } from '@/components/ui/primitives';
import type { PlaygroundMember } from './playground-shell';

/**
 * The brand pill (v2) — identity and commands, anchored top-left.
 *
 * The logo goes back to the workspace; the board name opens a small menu with
 * every command. Session controls live on the right beside the faces they
 * concern; the spaces switcher sits in the middle.
 */
export function TopBar({
  playground,
  saveStatus,
  connectionStatus,
  onOpenPalette,
  children,
}: {
  playground: { id: string; name: string; workspaceId: string; archived: boolean };
  saveStatus: SaveStatus;
  connectionStatus: ConnectionStatus;
  onOpenPalette: () => void;
  /** Extra pills that sit beside the brand (catch-up, focus timer). */
  children?: React.ReactNode;
}) {
  return (
    <header className="overlay top-3 left-3 flex max-w-[calc(100vw-1.5rem)] flex-col items-start gap-2">
      <div className="glass flex h-[52px] items-center gap-1.5 pr-3.5 pl-2">
        <Link
          href={`/w/${playground.workspaceId}`}
          className="grid h-9 w-9 place-items-center rounded-[11px] transition-colors duration-200 hover:bg-[var(--color-chrome-hover)]"
          aria-label="Back to workspace"
        >
          <BrandMark />
        </Link>

        <Dropdown
          align="start"
          trigger={({ toggle, ref }) => (
            <button
              ref={ref}
              type="button"
              onClick={toggle}
              className="flex h-9 max-w-[220px] items-center gap-1.5 rounded-[11px] px-2 text-[15px] font-semibold text-[var(--color-chrome-text)] transition-colors duration-200 hover:bg-[var(--color-chrome-hover)]"
            >
              <span className="truncate max-[760px]:max-w-[110px]">{playground.name}</span>
              <ChevronDownIcon size={14} />
            </button>
          )}
          items={[
            {
              id: 'all-commands',
              label: 'All commands',
              shortcut: '⌘K',
              icon: <CommandIcon size={14} />,
              onSelect: onOpenPalette,
            },
            {
              id: 'activity',
              label: 'Activity history',
              icon: <HistoryIcon size={14} />,
              onSelect: () => window.location.assign(`/p/${playground.id}/activity`),
            },
            'separator',
            {
              id: 'workspace',
              label: 'Back to workspace',
              icon: <HomeIcon size={14} />,
              onSelect: () => window.location.assign(`/w/${playground.workspaceId}`),
            },
          ]}
        />

        {playground.archived ? <span className="badge badge-neutral">Archived</span> : null}

        <span className="mx-1 h-5 w-px bg-[var(--color-chrome-border)] max-[760px]:hidden" aria-hidden />
        <span className="max-[760px]:hidden">
          <SaveIndicator status={saveStatus} connection={connectionStatus} />
        </span>
      </div>

      {/* On a phone the spaces tabs take the second row, so these drop below them. */}
      {children ? (
        <div className="flex flex-wrap items-center gap-2 max-[760px]:mt-[52px]">{children}</div>
      ) : null}
    </header>
  );
}

/** The v2 mark: three overlapping circles in the space colours. */
export function BrandMark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" aria-hidden>
      <circle cx="10" cy="10.5" r="6.5" fill="var(--color-space-study)" />
      <circle cx="18" cy="10.5" r="6.5" fill="var(--color-space-build)" style={{ mixBlendMode: 'multiply' }} />
      <circle cx="14" cy="17.5" r="6.5" fill="var(--color-space-plan)" style={{ mixBlendMode: 'multiply' }} />
    </svg>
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
                'glass flex h-[52px] items-center gap-2 text-[14px] font-semibold transition-colors duration-200',
                presenter?.userId
                  ? 'px-4 text-[var(--color-select)]'
                  : 'px-3.5 text-[var(--color-chrome-text)] hover:bg-white',
              )}
              aria-label={presenterName ? `${presenterName} presenting` : 'Presenter'}
              title={presenterName ? `${presenterName} presenting` : 'Presenter'}
            >
              <PresentIcon size={17} />
              {/* Compact until someone presents; then the name is the point. */}
              {presenterName ? `${presenterName} presenting` : null}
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
            'glass flex h-[52px] items-center gap-2 px-4 text-[14px] font-semibold transition-colors duration-200',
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
              className="glass flex h-[52px] items-center gap-2 px-3.5 text-[14px] font-semibold text-[var(--color-chrome-text)] transition-colors duration-200 hover:bg-white"
              aria-label="Who can edit"
              title="Who can edit"
            >
              <LockIcon size={16} />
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
        <span className="flex items-center gap-1.5 text-[13px] text-[var(--color-chrome-muted)]">
          <span className="h-[7px] w-[7px] rounded-full bg-[#f2b544]" aria-hidden /> Saving
        </span>
      );
    case 'reconnecting':
      return (
        <span className="flex items-center gap-1.5 text-[13px] text-[var(--color-warning)]">
          <Spinner size={11} /> Reconnecting
        </span>
      );
    case 'offline':
      return (
        <span
          className="flex items-center gap-1.5 text-[13px] text-[var(--color-warning)]"
          title="Changes are kept on this device and will sync when you reconnect."
        >
          <OfflineIcon size={13} /> Offline, changes kept
        </span>
      );
    default:
      return (
        <span className="flex items-center gap-1.5 text-[13px] text-[var(--color-chrome-muted)]">
          <span
            className="h-[7px] w-[7px] rounded-full bg-[#3ccb8b] shadow-[0_0_0_3px_rgb(60_203_139_/_0.16)]"
            aria-hidden
          />
          Saved
        </span>
      );
  }
}
