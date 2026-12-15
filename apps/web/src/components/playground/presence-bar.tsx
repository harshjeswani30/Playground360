'use client';

import { useEffect, useState } from 'react';
import type { Capability, PresenceUser } from '@playground/shared';
import type { RealtimeClient } from '@/lib/realtime/client';
import { usePeers } from '@/lib/realtime/hooks';
import { Avatar, Dropdown, Tooltip } from '@/components/ui/primitives';
import { CrownIcon, MicIcon, MicOffIcon, VideoIcon, cx } from '@/components/ui/icons';
import type { PlaygroundMember } from './playground-shell';

/**
 * The presence bar (§11): who is here, live.
 *
 * Top-right, stacked avatars. Each active peer shows their assigned colour —
 * the same colour as their cursor — so a cursor on the canvas is instantly
 * traceable to a face here.
 */
export function PresenceBar({
  client,
  members,
  viewerId,
  can,
  inline,
  bare,
}: {
  client: RealtimeClient | null;
  members: PlaygroundMember[];
  viewerId: string;
  can: (capability: Capability) => boolean;
  /** Skip the built-in top-right anchor; the shell supplies the cluster position. */
  inline?: boolean;
  /** Avatars only, for embedding in another pill (v2 right cluster). */
  bare?: boolean;
}) {
  const peers = usePeers(client);

  // Collapse a user's multiple tabs into one presence entry.
  const [present, setPresent] = useState<Map<string, PresenceUser>>(new Map());

  useEffect(() => {
    const byUser = new Map<string, PresenceUser>();
    for (const peer of peers) {
      const existing = byUser.get(peer.userId);
      if (!existing || peer.lastSeenAt > existing.lastSeenAt) byUser.set(peer.userId, peer);
    }
    if (client?.selfPresence) byUser.set(client.selfPresence.userId, client.selfPresence);
    setPresent(byUser);
  }, [peers, client]);

  const entries = [...present.values()].sort((a, b) => {
    // Presenter first, then hosts, then everyone by name.
    if (a.isPresenter !== b.isPresenter) return a.isPresenter ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  const overflow = Math.max(0, entries.length - 8);
  const shown = entries.slice(0, 8);

  const avatars = (
    <div className="flex -space-x-2" title={`${entries.length} ${entries.length === 1 ? 'person' : 'people'} here`}>
      {shown.map((peer) => (
        <PresenceAvatar
          key={peer.userId}
          peer={peer}
          isSelf={peer.userId === viewerId}
          canManage={can('comm:mute:others') || can('presenter:grant')}
          onGrantPresenter={() => client?.grantPresenter(peer.userId)}
          onMute={() => client?.forceMute(peer.userId, 'audio')}
          onRemove={
            can('comm:participant:remove') && peer.userId !== viewerId
              ? () => client?.removeParticipant(peer.userId)
              : undefined
          }
        />
      ))}
      {overflow > 0 ? (
        <span
          className="flex h-[34px] w-[34px] items-center justify-center rounded-full bg-[#eef0f3] text-[12px] font-semibold text-[var(--color-chrome-text)] ring-[2.5px] ring-white"
          title={`${overflow} more`}
        >
          +{overflow}
        </span>
      ) : null}
    </div>
  );

  if (bare) return avatars;

  const body = (
    <>
      <div className="panel-chrome flex items-center gap-1 px-2 py-1.5">
        <span className="mr-1 text-[11px] text-[var(--color-chrome-muted)]">
          {entries.length} {entries.length === 1 ? 'person' : 'people'}
        </span>

        <div className="flex -space-x-2">
          {shown.map((peer) => (
            <PresenceAvatar
              key={peer.userId}
              peer={peer}
              isSelf={peer.userId === viewerId}
              canManage={can('comm:mute:others') || can('presenter:grant')}
              onGrantPresenter={() => client?.grantPresenter(peer.userId)}
              onMute={() => client?.forceMute(peer.userId, 'audio')}
              onRemove={
                can('comm:participant:remove') && peer.userId !== viewerId
                  ? () => client?.removeParticipant(peer.userId)
                  : undefined
              }
            />
          ))}

          {overflow > 0 ? (
            <span
              className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-[var(--color-chrome-raised)] bg-[var(--color-chrome-hover)] text-[11px] font-semibold text-[var(--color-chrome-text)]"
              title={`${overflow} more`}
            >
              +{overflow}
            </span>
          ) : null}
        </div>
      </div>

      {members.length > entries.length ? (
        <Tooltip label={`${members.length - entries.length} invited, not here now`}>
          <span className="panel-chrome px-2 py-1.5 text-[11px] text-[var(--color-chrome-muted)]">
            {members.length} invited
          </span>
        </Tooltip>
      ) : null}
    </>
  );

  if (inline) return <div className="flex items-center gap-2">{body}</div>;

  return <div className="overlay top-3 right-3 flex items-center gap-2">{body}</div>;
}

function PresenceAvatar({
  peer,
  isSelf,
  canManage,
  onGrantPresenter,
  onMute,
  onRemove,
}: {
  peer: PresenceUser;
  isSelf: boolean;
  canManage: boolean;
  onGrantPresenter: () => void;
  onMute: () => void;
  onRemove?: () => void;
}) {
  const badge = (
    <span className="relative inline-block">
      <Avatar
        name={peer.name}
        src={peer.avatarUrl}
        color={peer.color}
        size={34}
        ring="#ffffff"
        title={isSelf ? `${peer.name} (you)` : peer.name}
      />
      {peer.isPresenter ? (
        <span
          className="absolute -top-1 -right-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[var(--color-accent)] text-white"
          title="Presenting"
        >
          <CrownIcon size={9} />
        </span>
      ) : null}
      {peer.media.audio ? (
        <span
          className={cx(
            'absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[var(--color-chrome-ink)] text-white',
            peer.media.speaking && 'speaking-ring',
          )}
        >
          <MicIcon size={8} />
        </span>
      ) : null}
    </span>
  );

  if (!canManage || isSelf) {
    return <span className="transition-transform hover:z-10 hover:scale-110">{badge}</span>;
  }

  return (
    <Dropdown
      align="end"
      trigger={({ toggle, ref }) => (
        <button ref={ref} type="button" onClick={toggle} className="transition-transform hover:z-10 hover:scale-110">
          {badge}
        </button>
      )}
      items={[
        { id: 'name', label: peer.name, disabled: true, onSelect: () => {} },
        'separator',
        {
          id: 'present',
          label: 'Make presenter',
          icon: <CrownIcon size={14} />,
          onSelect: onGrantPresenter,
        },
        {
          id: 'mute',
          label: peer.media.audio ? 'Mute' : 'Already muted',
          icon: peer.media.audio ? <MicOffIcon size={14} /> : <MicIcon size={14} />,
          disabled: !peer.media.audio,
          onSelect: onMute,
        },
        ...(onRemove
          ? [
              'separator' as const,
              {
                id: 'remove',
                label: 'Remove from playground',
                danger: true,
                onSelect: onRemove,
              } as const,
            ]
          : []),
      ]}
    />
  );
}

void VideoIcon;
