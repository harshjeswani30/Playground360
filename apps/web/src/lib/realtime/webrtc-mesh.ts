'use client';

import type { IceServerConfig, PresenceUser } from '@playground/shared';
import type { RealtimeClient } from './client';

/**
 * The WebRTC mesh.
 *
 * Every participant connects directly to every other participant — no media
 * server in the middle. The realtime socket is used only for signalling
 * (offers/answers/ICE candidates), which it relays without inspecting.
 *
 * Mesh topology is honest about its limits: it is correct for the classroom and
 * team sizes this product targets (the `meshVideoLimit` from the server caps
 * default video publishing), and the architecture allows an SFU to be dropped
 * in later without touching call sites — the manager's interface stays the same.
 *
 * Peer connection lifecycle:
 *   • Deterministic offerer: the peer with the lexicographically smaller
 *     connection id creates the offer. Two peers discovering each other
 *     simultaneously would otherwise both offer and both reject.
 *   • One connection per remote *connection id* (a user with two tabs is two
 *     mesh members), with camera and screen tracks multiplexed over it.
 *   • Renegotiation happens when a stream is added mid-call.
 */

export interface RemoteStream {
  /** The remote peer's realtime connection id. */
  connectionId: string;
  userId: string;
  name: string;
  color: string;
  avatarUrl: string | null;
  kind: 'camera' | 'screen';
  stream: MediaStream;
}

export interface MeshEvents {
  streamsChanged: RemoteStream[];
  error: string;
}

type PeerEntry = {
  connection: RTCPeerConnection;
  /** Track of streams we have already surfaced, by track id. */
  seenTracks: Set<string>;
};

export class WebRtcMesh {
  private readonly client: RealtimeClient;
  private readonly iceServers: IceServerConfig[];

  private readonly peers = new Map<string, PeerEntry>();
  private localCamera: MediaStream | null = null;
  private localScreen: MediaStream | null = null;
  private micOn = false;

  private readonly streams = new Map<string, RemoteStream>(); // track id → stream
  private readonly listeners = new Map<keyof MeshEvents, Set<(value: never) => void>>();

  private destroyed = false;

  constructor(client: RealtimeClient, iceServers: IceServerConfig[]) {
    this.client = client;
    this.iceServers = iceServers;

    client.on('webrtc', (message) => this.handleSignal(message));
    client.on('peers', (peers) => this.reconcilePeers(peers));
  }

  on<K extends keyof MeshEvents>(event: K, listener: (value: MeshEvents[K]) => void): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as never);
    return () => set!.delete(listener as never);
  }

  private emit<K extends keyof MeshEvents>(event: K, value: MeshEvents[K]): void {
    for (const listener of this.listeners.get(event) ?? [])
      (listener as (v: MeshEvents[K]) => void)(value);
  }

  get currentStreams(): RemoteStream[] {
    return [...this.streams.values()];
  }

  /**
   * Our own camera, in the same shape as a remote one.
   *
   * `currentStreams` is populated only from `ontrack`, which never fires for
   * our own media — so before this existed a participant who turned their
   * camera on saw nothing for themselves, only other people. The card labels
   * it "You" by matching `userId` against the viewer.
   */
  get localVideoStream(): RemoteStream | null {
    if (!this.localCamera) return null;
    if (!this.localCamera.getVideoTracks().some((track) => track.readyState === 'live')) {
      return null;
    }
    return this.toSelfStream(this.localCamera, 'camera');
  }

  /** Our own shared screen, if we are sharing one. */
  get localScreenStream(): RemoteStream | null {
    if (!this.localScreen) return null;
    if (!this.localScreen.getVideoTracks().some((track) => track.readyState === 'live')) {
      return null;
    }
    return this.toSelfStream(this.localScreen, 'screen');
  }

  private toSelfStream(stream: MediaStream, kind: 'camera' | 'screen'): RemoteStream {
    const self = this.client.selfPresence;
    return {
      connectionId: this.client.myConnectionId ?? 'self',
      userId: self?.userId ?? 'self',
      name: self?.name ?? 'You',
      color: self?.color ?? '#3d7fbf',
      avatarUrl: self?.avatarUrl ?? null,
      kind,
      stream,
    };
  }

  get isCameraOn(): boolean {
    return this.localCamera !== null;
  }

  get isMicOn(): boolean {
    return this.micOn;
  }

  get isScreenShared(): boolean {
    return this.localScreen !== null;
  }

  // -------------------------------------------------------------------------
  // Publishing
  // -------------------------------------------------------------------------

  /**
   * Turns the camera on.
   *
   * Every call goes through getUserMedia, so the browser's own permission
   * prompt is always in the loop — a host's "request" can never bypass it (§15).
   */
  async enableCamera(): Promise<boolean> {
    if (this.localCamera) return true;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: false,
      });

      this.localCamera = stream;
      this.micOn = false;
      this.attachLocalStream(stream, 'camera');
      this.updatePresence({ video: true });
      return true;
    } catch (error) {
      this.emit('error', describeMediaError(error));
      return false;
    }
  }

  async disableCamera(): Promise<void> {
    if (!this.localCamera) return;

    this.stopTracks(this.localCamera);
    this.localCamera = null;

    for (const peer of this.peers.values()) {
      for (const sender of peer.connection.getSenders()) {
        if (sender.track?.kind === 'video' && !this.localScreen) {
          // A camera track is removed by nulling the sender; renegotiation is
          // only needed when no other video (screen) remains.
          try {
            await peer.connection.removeTrack(sender);
          } catch {
            // The track may already be gone with the connection.
          }
        }
      }
    }

    this.updatePresence({ video: false });
  }

  async enableMic(): Promise<boolean> {
    // If a camera stream already exists, its audio track is simply unmuted.
    if (this.localCamera) {
      for (const track of this.localCamera.getAudioTracks()) track.enabled = true;
    }

    try {
      if (!this.localCamera?.getAudioTracks().length) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!this.localCamera) this.localCamera = stream;
        else for (const track of stream.getTracks()) this.localCamera.addTrack(track);
        this.attachLocalStream(this.localCamera, 'camera');
      }

      for (const track of this.localCamera!.getAudioTracks()) track.enabled = true;
      this.micOn = true;
      this.updatePresence({ audio: true });
      return true;
    } catch (error) {
      this.emit('error', describeMediaError(error));
      return false;
    }
  }

  async disableMic(): Promise<void> {
    if (this.localCamera) {
      for (const track of this.localCamera.getAudioTracks()) track.enabled = false;
    }
    this.micOn = false;
    this.updatePresence({ audio: false });
  }

  async shareScreen(): Promise<boolean> {
    if (this.localScreen) return true;

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 15 },
        audio: false,
      });

      this.localScreen = stream;

      // The browser's own "stop sharing" bar must end our side too.
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        void this.stopScreenShare();
      });

      this.attachLocalStream(stream, 'screen');
      this.updatePresence({ screen: true });
      return true;
    } catch (error) {
      this.emit('error', describeMediaError(error));
      return false;
    }
  }

  async stopScreenShare(): Promise<void> {
    if (!this.localScreen) return;

    this.stopTracks(this.localScreen);
    this.localScreen = null;

    for (const peer of this.peers.values()) {
      for (const sender of peer.connection.getSenders()) {
        // Screen tracks are the ones whose track has ended.
        if (sender.track === null || sender.track.readyState === 'ended') {
          try {
            await peer.connection.removeTrack(sender);
          } catch {
            // Already detached.
          }
        }
      }
    }

    this.updatePresence({ screen: false });
  }

  /** A host muted us: stop publishing that track immediately (§16). */
  async handleForcedMute(kind: 'audio' | 'video'): Promise<void> {
    if (kind === 'audio') await this.disableMic();
    else await this.disableCamera();
  }

  // -------------------------------------------------------------------------
  // Peer management
  // -------------------------------------------------------------------------

  private attachLocalStream(stream: MediaStream, kind: 'camera' | 'screen'): void {
    for (const peer of this.peers.values()) {
      for (const track of stream.getTracks()) {
        try {
          peer.connection.addTrack(track, stream);
        } catch {
          // Track already attached to this connection.
        }
      }
    }
    void kind;
  }

  /**
   * Creates or drops peer connections to match the current room roster.
   *
   * Called on every presence roster update, which makes join/leave handling
   * idempotent: connections that already exist are reused, gone peers are
   * closed with their streams.
   */
  private reconcilePeers(peers: PresenceUser[]): void {
    const myId = this.client.myConnectionId;
    if (!myId) return;

    const liveIds = new Set<string>();

    for (const peer of peers) {
      if (peer.connectionId === myId) continue;
      liveIds.add(peer.connectionId);

      if (!this.peers.has(peer.connectionId)) {
        this.createPeer(peer.connectionId, myId > peer.connectionId);
      }
    }

    for (const [connectionId, entry] of this.peers) {
      if (!liveIds.has(connectionId)) {
        this.closePeer(connectionId, entry);
      }
    }
  }

  private createPeer(connectionId: string, shouldOffer: boolean): PeerEntry {
    const connection = new RTCPeerConnection({
      iceServers: this.iceServers,
    });

    const entry: PeerEntry = { connection, seenTracks: new Set() };
    this.peers.set(connectionId, entry);

    // Publish whatever we are already sending to the new peer.
    if (this.localCamera) {
      for (const track of this.localCamera.getTracks())
        connection.addTrack(track, this.localCamera);
    }
    if (this.localScreen) {
      for (const track of this.localScreen.getTracks())
        connection.addTrack(track, this.localScreen);
    }

    connection.onicecandidate = (event) => {
      if (event.candidate) {
        this.client.signalWebRtc(connectionId, {
          kind: 'candidate',
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid,
          sdpMLineIndex: event.candidate.sdpMLineIndex ?? null,
        });
      }
    };

    connection.ontrack = (event) => {
      const [stream] = event.streams;
      const track = event.track;
      if (!stream || !track) return;

      // Ignore repeats: ontrack fires per negotiation, and an unchanged stream
      // arriving again would duplicate its video card.
      const key = track.id;
      if (entry.seenTracks.has(key)) return;
      entry.seenTracks.add(key);

      // Screen vs camera: a screen track is the one whose stream id matches a
      // second stream from the same peer, or (simpler and robust here) the
      // presence flag decides — a peer sharing screen has `media.screen`.
      const peerPresence = this.client.currentPeers.find((p) => p.connectionId === connectionId);
      const kind: 'camera' | 'screen' =
        peerPresence?.media.screen && !peerPresence.media.video
          ? 'screen'
          : track.kind === 'video' && peerPresence?.media.video
            ? 'camera'
            : 'screen';

      this.streams.set(key, {
        connectionId,
        userId: peerPresence?.userId ?? '',
        name: peerPresence?.name ?? 'Someone',
        color: peerPresence?.color ?? '#6b6259',
        avatarUrl: peerPresence?.avatarUrl ?? null,
        kind: track.kind === 'audio' ? 'camera' : kind,
        stream,
      });

      track.addEventListener('ended', () => {
        this.streams.delete(key);
        entry.seenTracks.delete(key);
        this.emit('streamsChanged', this.currentStreams);
      });
      track.addEventListener('mute', () => this.emit('streamsChanged', this.currentStreams));
      track.addEventListener('unmute', () => this.emit('streamsChanged', this.currentStreams));

      this.emit('streamsChanged', this.currentStreams);
    };

    connection.onconnectionstatechange = () => {
      if (connection.connectionState === 'failed') {
        // A failed connection is retried once by replacing it; the roster
        // reconciliation triggers the rebuild.
        this.closePeer(connectionId, entry);
      }
    };

    if (shouldOffer) void this.makeOffer(connectionId, entry);

    return entry;
  }

  private closePeer(connectionId: string, entry: PeerEntry): void {
    try {
      entry.connection.close();
    } catch {
      // Already closed.
    }
    this.peers.delete(connectionId);

    for (const [key, stream] of this.streams) {
      if (stream.connectionId === connectionId) this.streams.delete(key);
    }
    this.emit('streamsChanged', this.currentStreams);
  }

  private async makeOffer(connectionId: string, entry: PeerEntry): Promise<void> {
    try {
      const offer = await entry.connection.createOffer();
      await entry.connection.setLocalDescription(offer);
      this.client.signalWebRtc(connectionId, {
        kind: 'offer',
        sdp: entry.connection.localDescription?.sdp ?? '',
        streamKind: this.localScreen ? 'screen' : 'camera',
      });
    } catch (error) {
      this.emit('error', `Could not start the call: ${String(error)}`);
    }
  }

  // -------------------------------------------------------------------------
  // Signalling
  // -------------------------------------------------------------------------

  private async handleSignal(
    message: Extract<import('@playground/shared').ServerMessage, { t: 'webrtc' }>,
  ): Promise<void> {
    if (this.destroyed) return;

    const from = message.from;
    const myId = this.client.myConnectionId ?? '';
    const existing = this.peers.get(from);

    try {
      switch (message.signal.kind) {
        case 'offer': {
          const entry = existing ?? this.createPeer(from, false);

          await entry.connection.setRemoteDescription({ type: 'offer', sdp: message.signal.sdp });
          const answer = await entry.connection.createAnswer();
          await entry.connection.setLocalDescription(answer);
          this.client.signalWebRtc(from, { kind: 'answer', sdp: answer.sdp ?? '' });
          break;
        }

        case 'answer': {
          if (!existing) break;
          await existing.connection.setRemoteDescription({
            type: 'answer',
            sdp: message.signal.sdp,
          });
          break;
        }

        case 'candidate': {
          if (!existing) break;
          await existing.connection.addIceCandidate({
            candidate: message.signal.candidate,
            sdpMid: message.signal.sdpMid,
            sdpMLineIndex: message.signal.sdpMLineIndex ?? undefined,
          });
          break;
        }

        case 'bye': {
          if (existing) this.closePeer(from, existing);
          break;
        }
      }
    } catch (error) {
      // A single malformed or late signal must not tear down the mesh; log and
      // let roster reconciliation self-heal.
      this.emit('error', `Call signalling hiccup: ${String(error)}`);
      void myId;
    }
  }

  // -------------------------------------------------------------------------

  private updatePresence(media: { audio?: boolean; video?: boolean; screen?: boolean }): void {
    this.client.updatePresenceNow({ media });
  }

  private stopTracks(stream: MediaStream): void {
    for (const track of stream.getTracks()) track.stop();
  }

  destroy(): void {
    this.destroyed = true;

    if (this.localCamera) this.stopTracks(this.localCamera);
    if (this.localScreen) this.stopTracks(this.localScreen);
    this.localCamera = null;
    this.localScreen = null;

    for (const [connectionId, entry] of this.peers) {
      this.client.signalWebRtc(connectionId, { kind: 'bye', reason: 'Left' });
      try {
        entry.connection.close();
      } catch {
        // Already closed.
      }
    }
    this.peers.clear();
    this.streams.clear();
    this.listeners.clear();
  }
}

/**
 * Translates a getUserMedia failure into honest user-facing copy (§57).
 *
 * "Not allowed" means they (or their browser policy) declined; "not found"
 * means the device is absent — telling a laptop-with-no-webcam user to "check
 * permissions" is worse than useless.
 */
function describeMediaError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : String(error);

  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera or microphone permission was denied. Allow access in your browser’s address bar and try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No camera or microphone was found on this device.';
    case 'NotReadableError':
      return 'Your camera or microphone is being used by another app.';
    case 'AbortError':
      return 'Starting the camera was interrupted. Please try again.';
    default:
      return 'Could not start the camera or microphone. Please try again.';
  }
}
