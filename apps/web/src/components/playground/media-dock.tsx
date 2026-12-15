'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Capability, PresenceUser } from '@playground/shared';
import type { RealtimeClient } from '@/lib/realtime/client';
import type { WebRtcMesh, RemoteStream } from '@/lib/realtime/webrtc-mesh';
import { usePeers } from '@/lib/realtime/hooks';
import { Tooltip, useToast } from '@/components/ui/primitives';
import { Avatar } from '@/components/ui/primitives';
import {
  ChevronDownIcon,
  CloseIcon,
  HandRaiseIcon,
  MicIcon,
  MicOffIcon,
  ScreenIcon,
  VideoIcon,
  VideoOffIcon,
  cx,
} from '@/components/ui/icons';

/**
 * The floating media dock (§13, §14).
 *
 * The dock bar itself is not positioned here — the shell places it in the
 * bottom-left control cluster. What this component owns is the **video
 * column**: a single viewport-anchored column pinned to the right edge,
 * showing everyone with a camera on, including yourself.
 *
 * Two properties matter, and both were wrong before:
 *
 *   • **Your own camera is in the list.** `mesh.currentStreams` only ever
 *     contained remote peers, because tracks arrive through `ontrack` and our
 *     own media never does. Turning your camera on showed you nothing at all.
 *
 *   • **It is one column, not one-per-peer floating cards.** The spec's intent
 *     is that video must not consume canvas *area*, and a column satisfies
 *     that: it is anchored to the viewport, so panning and zooming the
 *     playground never moves it, and the canvas underneath it is untouched. It
 *     appears only while somebody actually has a camera on.
 */
export function MediaDock({
  client,
  mesh,
  can,
  viewerId,
  sidePanelOpen = false,
}: {
  client: RealtimeClient | null;
  mesh: WebRtcMesh | null;
  can: (capability: Capability) => boolean;
  viewerId: string;
  /** True while the chat or files panel occupies the right-hand strip. */
  sidePanelOpen?: boolean;
}) {
  const toast = useToast();
  const peers = usePeers(client);

  const [streams, setStreams] = useState<RemoteStream[]>([]);
  const [collapsed, setCollapsed] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [screenOn, setScreenOn] = useState(false);
  const [handRaised, setHandRaised] = useState(false);

  useEffect(() => {
    if (!mesh) return;

    const offStreams = mesh.on('streamsChanged', setStreams);
    const offErrors = mesh.on('error', (message) => toast.error(message));

    // A host may force-mute us; the UI must follow (§16).
    const offForced = client?.on('forceMuted', async (message) => {
      await mesh.handleForcedMute(message.kind);
      if (message.kind === 'audio') setMicOn(false);
      else setCameraOn(false);
      toast.success(
        `A host turned off your ${message.kind === 'audio' ? 'microphone' : 'camera'}.`,
      );
    });

    return () => {
      offStreams();
      offErrors();
      offForced?.();
    };
  }, [mesh, client, toast]);

  /**
   * Everyone to show in the column: ourselves first, then remote peers.
   *
   * Reading the local streams through the mesh's getters rather than storing
   * them means there is one source of truth for "is my camera live" — the
   * MediaStream itself. A track ended by the OS or by a device being
   * unplugged disappears from the column without any state to keep in sync.
   */
  const videoStreams = useMemo(() => {
    const hasLiveVideo = (stream: RemoteStream) =>
      stream.stream.getVideoTracks().some((track) => track.readyState === 'live');

    const local = [mesh?.localVideoStream, mesh?.localScreenStream].filter(
      (stream): stream is RemoteStream => Boolean(stream) && hasLiveVideo(stream as RemoteStream),
    );

    const remote = streams.filter((stream) => stream.kind === 'camera' && hasLiveVideo(stream));

    return [...local, ...remote];
    // `cameraOn`/`screenOn` are read so the column re-renders the moment our
    // own capture starts or stops; the mesh getters themselves are not reactive.
  }, [streams, mesh, cameraOn, screenOn]);

  const canPublishAudio = can('comm:audio:publish');
  const canPublishVideo = can('comm:video:publish');
  const canPublishScreen = can('comm:screen:publish');

  const toggleCamera = async () => {
    if (!mesh) return;
    if (cameraOn) {
      await mesh.disableCamera();
      setCameraOn(false);
    } else {
      const ok = await mesh.enableCamera();
      setCameraOn(ok);
    }
  };

  const toggleMic = async () => {
    if (!mesh) return;
    if (micOn) {
      await mesh.disableMic();
      setMicOn(false);
    } else {
      const ok = await mesh.enableMic();
      setMicOn(ok);
    }
  };

  const toggleScreen = async () => {
    if (!mesh) return;
    if (screenOn) {
      await mesh.stopScreenShare();
      setScreenOn(false);
    } else {
      const ok = await mesh.shareScreen();
      setScreenOn(ok);
    }
  };

  const toggleHand = () => {
    const next = !handRaised;
    setHandRaised(next);
    client?.updatePresenceNow({ media: { handRaised: next } });
  };

  const speakingPeerIds = new Set(
    peers.filter((peer) => peer.media.audio && peer.media.speaking).map((peer) => peer.userId),
  );

  return (
    <>
      {/*
        The video column.

        Pinned to the right edge of the *viewport*, spanning the height between
        the top bar and the bottom controls, so it never overlaps either. It is
        a column rather than a stack of floating cards because that is what
        makes it predictable: cards arrive and leave as people toggle cameras,
        and the column keeps its shape while they do.

        Rendered only when somebody has a camera on — an empty column would
        reserve a strip of the canvas for nothing.
      */}
      {videoStreams.length > 0 && !collapsed ? (
        <div
          className={cx(
            // `top-16` anchors it below the top bar; the height comes from the
            // cards themselves, capped so a room full of cameras scrolls
            // instead of running off the bottom.
            'overlay top-[76px] flex w-[238px] flex-col gap-2',
            // 16rem clears the chat/files panel (w-80 = 20rem) plus its margin.
            sidePanelOpen ? 'right-[21rem]' : 'right-3',
          )}
        >
          <div className="flex items-center justify-between px-1">
            <span className="text-[10px] font-semibold tracking-wide text-[var(--color-chrome-muted)] uppercase">
              {videoStreams.length === 1 ? '1 camera' : `${videoStreams.length} cameras`}
            </span>
            <Tooltip label="Hide cameras">
              <button
                type="button"
                onClick={() => setCollapsed(true)}
                className="rounded p-0.5 text-[var(--color-chrome-muted)] hover:text-[var(--color-chrome-text)]"
                aria-label="Hide cameras"
              >
                <CloseIcon size={13} />
              </button>
            </Tooltip>
          </div>

          {/*
            Height is driven by the cards, not stretched to the bottom of the
            window. A full-height transparent strip would be an invisible
            overlay swallowing canvas clicks down the whole right edge —
            `pointer-events` are live across the element's box, not just where
            a card happens to be painted.
          */}
          <div className="chrome-scroll flex max-h-[calc(100dvh-8rem)] min-h-0 flex-col gap-2 overflow-y-auto">
            {videoStreams.map((stream) => (
              <VideoCard
                key={`${stream.connectionId}:${stream.kind}`}
                stream={stream}
                speaking={speakingPeerIds.has(stream.userId)}
                isSelf={stream.userId === viewerId}
              />
            ))}
          </div>
        </div>
      ) : null}

      {videoStreams.length > 0 && collapsed ? (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className={cx(
            'overlay top-[76px] panel-chrome flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] text-[var(--color-chrome-muted)] hover:text-[var(--color-chrome-text)]',
            sidePanelOpen ? 'right-[21rem]' : 'right-3',
          )}
          aria-label="Show cameras"
        >
          <ChevronDownIcon size={13} />
          Show {videoStreams.length} camera{videoStreams.length === 1 ? '' : 's'}
        </button>
      ) : null}

      {/*
        The dock itself.
        Not positioned here: the shell places this bar in the bottom-left
        control cluster, next to the chat and files toggles. It used to sit
        centred at the bottom, which put it directly under the AI-supervision
        disclosure — a status line lying across the mic and camera buttons.
      */}
      <div className="toolbar">
        {canPublishAudio ? (
          <Tooltip label={micOn ? 'Mute' : 'Unmute'}>
            <button
              type="button"
              className={cx('tool-button', micOn && 'text-[var(--color-success)]')}
              onClick={toggleMic}
              aria-label={micOn ? 'Mute microphone' : 'Unmute microphone'}
              aria-pressed={micOn}
            >
              {micOn ? <MicIcon size={17} /> : <MicOffIcon size={17} />}
            </button>
          </Tooltip>
        ) : null}

        {canPublishVideo ? (
          <Tooltip label={cameraOn ? 'Turn camera off' : 'Turn camera on'}>
            <button
              type="button"
              className={cx('tool-button', cameraOn && 'text-[var(--color-success)]')}
              onClick={toggleCamera}
              aria-label={cameraOn ? 'Turn camera off' : 'Turn camera on'}
              aria-pressed={cameraOn}
            >
              {cameraOn ? <VideoIcon size={17} /> : <VideoOffIcon size={17} />}
            </button>
          </Tooltip>
        ) : null}

        {canPublishScreen ? (
          <Tooltip label={screenOn ? 'Stop sharing' : 'Share screen'}>
            <button
              type="button"
              className={cx('tool-button', screenOn && 'text-[var(--color-accent)]')}
              onClick={toggleScreen}
              aria-label={screenOn ? 'Stop sharing screen' : 'Share screen'}
              aria-pressed={screenOn}
            >
              <ScreenIcon size={17} />
            </button>
          </Tooltip>
        ) : null}

        <div className="toolbar-divider" />

        <Tooltip label={handRaised ? 'Lower hand' : 'Raise hand'}>
          <button
            type="button"
            className={cx('tool-button', handRaised && 'text-[var(--color-warning)]')}
            onClick={toggleHand}
            aria-label={handRaised ? 'Lower hand' : 'Raise hand'}
            aria-pressed={handRaised}
          >
            <HandRaiseIcon size={17} />
          </button>
        </Tooltip>
      </div>

      {/* Raised hands surface near the dock so a host notices them. */}
      <RaisedHands peers={peers} viewerId={viewerId} />
    </>
  );
}

function VideoCard({
  stream,
  speaking,
  isSelf,
}: {
  stream: RemoteStream;
  speaking: boolean;
  isSelf: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const element = videoRef.current;
    if (!element) return;
    element.srcObject = stream.stream;
    // Remote video must never be silent: audio is what a call is for. Our own
    // card is muted instead — playing our own microphone back through the
    // speakers is a feedback loop, not a feature.
    void element.play().catch(() => undefined);
  }, [stream.stream]);

  return (
    <div
      className={cx(
        'panel-chrome group relative aspect-video w-full shrink-0 overflow-hidden',
        speaking && !isSelf && 'ring-2 ring-[var(--color-success)]',
      )}
    >
      <video
        ref={videoRef}
        // Mirrored only for your own *camera*, the way every video tool shows
        // you yourself — a camera that moves the "wrong" way is disorienting.
        //
        // A shared screen is never mirrored: it is a picture of something
        // real, and flipping it makes text unreadable and left/right wrong.
        className={cx(
          'h-full w-full bg-[#16171b] object-cover',
          isSelf && stream.kind === 'camera' && '-scale-x-100',
        )}
        autoPlay
        playsInline
        muted={isSelf}
      />

      {stream.kind === 'screen' ? (
        <span className="absolute top-1.5 left-1.5 badge badge-info">Screen</span>
      ) : null}

      {isSelf ? (
        <span className="absolute top-1.5 left-1.5 rounded bg-black/55 px-1.5 py-0.5 text-[10px] font-medium text-white">
          You
        </span>
      ) : null}

      <div className="absolute right-0 bottom-0 left-0 flex items-center gap-1.5 bg-gradient-to-t from-black/70 to-transparent px-2 py-1.5">
        <Avatar name={stream.name} src={stream.avatarUrl} color={stream.color} size={18} />
        <span className="truncate text-[11px] font-medium text-white">
          {isSelf ? 'You' : stream.name}
        </span>
      </div>
    </div>
  );
}

function RaisedHands({ peers, viewerId }: { peers: PresenceUser[]; viewerId: string }) {
  const hands = peers.filter((peer) => peer.media.handRaised && peer.userId !== viewerId);
  if (hands.length === 0) return null;

  return (
    <div className="overlay bottom-[104px] left-1/2 -translate-x-1/2">
      <div className="panel-chrome flex items-center gap-2 px-3 py-1.5 text-[12px] text-[var(--color-chrome-text)]">
        <span className="text-[var(--color-warning)]">
          <HandRaiseIcon size={14} />
        </span>
        {hands.length === 1
          ? `${hands[0]!.name} raised their hand`
          : `${hands.length} people raised their hands`}
        <button
          type="button"
          className="opacity-60 transition-opacity hover:opacity-100"
          aria-label="Dismiss"
          onClick={(event) => {
            (event.currentTarget.parentElement as HTMLElement).remove();
          }}
        >
          <CloseIcon size={12} />
        </button>
      </div>
    </div>
  );
}
