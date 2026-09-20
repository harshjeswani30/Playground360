import {
  CLOSE_CODE,
  buildActivityEvent,
  chatMessageSchema,
  createId,
  editingModeSchema,
  mediaRequestSchema,
  presencePatchSchema,
  type ActivityEvent,
  type ActivityEventType,
  type ClientMessage,
  type PlaygroundRole,
} from '@playground/shared';
import { supabase } from '@playground/db';
import type { Connection } from './connection.js';
import type { Room } from './room.js';
import { logger } from './logger.js';

/**
 * The JSON control plane.
 *
 * Every handler re-checks the acting connection's capability before doing
 * anything. The client's own capability list is only used to decide what UI to
 * show — it is never trusted here (§48).
 */

export interface HandlerDeps {
  emitActivity: (event: ActivityEvent) => void;
}

/** Pending "please turn on your camera" requests, keyed by request id. */
interface MediaRequest {
  id: string;
  fromUserId: string;
  fromName: string;
  toUserId: string;
  kind: 'audio' | 'video';
  expiresAt: number;
}

const mediaRequests = new Map<string, MediaRequest>();
const MEDIA_REQUEST_TTL_MS = 60_000;

function pruneMediaRequests(): void {
  const now = Date.now();
  for (const [id, request] of mediaRequests) {
    if (request.expiresAt < now) mediaRequests.delete(id);
  }
}

export async function handleClientMessage(
  room: Room,
  connection: Connection,
  message: ClientMessage,
  deps: HandlerDeps,
): Promise<void> {
  switch (message.t) {
    case 'ping':
      connection.lastPongAt = Date.now();
      connection.lastSeenAt = Date.now();
      connection.send({ t: 'pong', ts: message.ts, serverTime: Date.now() });
      return;

    case 'presence':
      handlePresence(room, connection, message.patch, deps);
      return;

    case 'presence:sync':
      connection.send({ t: 'presence:sync', peers: room.peers(connection.connectionId) });
      return;

    case 'presenter:claim':
      await handlePresenterClaim(room, connection, deps);
      return;

    case 'presenter:release':
      await handlePresenterRelease(room, connection, deps);
      return;

    case 'presenter:grant':
      await handlePresenterGrant(room, connection, message.userId, deps);
      return;

    case 'presenter:revoke':
      await handlePresenterRevoke(room, connection, deps);
      return;

    case 'presentation:set':
      await handlePresentationSet(room, connection, message.active, deps);
      return;

    case 'follow:enforce':
      handleFollowEnforce(room, connection, message.enabled, deps);
      return;

    case 'follow:self':
      connection.following = message.enabled;
      return;

    case 'editing-mode:set':
      await handleEditingMode(room, connection, message.mode, deps);
      return;

    case 'media:request':
      handleMediaRequest(room, connection, message, deps);
      return;

    case 'media:respond':
      handleMediaResponse(room, connection, message.requestId, message.accepted, deps);
      return;

    case 'media:force-mute':
      handleForceMute(room, connection, message.userId, message.kind, deps);
      return;

    case 'participant:remove':
      await handleParticipantRemove(room, connection, message.userId, deps);
      return;

    case 'webrtc':
      handleWebRtcSignal(room, connection, message);
      return;

    case 'chat':
      await handleChat(room, connection, message, deps);
      return;

    case 'access:refresh':
      connection.send({
        t: 'access:changed',
        capabilities: [...connection.capabilities],
        role: connection.role,
        isPresenter: room.isPresenter(connection.userId),
      });
      return;

    default:
      connection.send({ t: 'error', code: 'UNKNOWN_MESSAGE', message: 'Unsupported message', fatal: false });
  }
}

// ---------------------------------------------------------------------------
// Presence
// ---------------------------------------------------------------------------

function handlePresence(
  room: Room,
  connection: Connection,
  rawPatch: unknown,
  deps: HandlerDeps,
): void {
  if (!connection.allowPresence()) {
    // Silently dropped rather than erroring: a client briefly exceeding the
    // cursor budget is normal, and an error toast per frame would be absurd.
    return;
  }

  const parsed = presencePatchSchema.safeParse(rawPatch);
  if (!parsed.success) return;

  const patch = parsed.data;
  const applied: Record<string, unknown> = {};

  if (patch.cursor !== undefined) {
    connection.cursor = patch.cursor;
    applied.cursor = patch.cursor;
  }
  if (patch.viewport !== undefined) {
    connection.viewport = patch.viewport;
    applied.viewport = patch.viewport;
  }
  if (patch.selection !== undefined) {
    connection.selection = patch.selection;
    applied.selection = patch.selection;
  }
  if (patch.editing !== undefined) {
    connection.editing = patch.editing;
    applied.editing = patch.editing;
  }
  if (patch.focusedApp !== undefined) {
    connection.focusedApp = patch.focusedApp;
    applied.focusedApp = patch.focusedApp;
  }

  if (patch.media) {
    const previous = { ...connection.media };
    connection.media = { ...connection.media, ...patch.media };
    applied.media = connection.media;

    // Camera/mic transitions are real activity; speaking flicker is not.
    emitMediaTransitions(room, connection, previous, deps);
  }

  if (Object.keys(applied).length > 0) {
    room.queuePresence(connection, applied);
  }
}

function emitMediaTransitions(
  room: Room,
  connection: Connection,
  previous: { audio: boolean; video: boolean; screen: boolean },
  deps: HandlerDeps,
): void {
  const current = connection.media;
  const transitions: [boolean, boolean, ActivityEventType][] = [
    [previous.video, current.video, current.video ? 'CAMERA_ENABLED' : 'CAMERA_DISABLED'],
    [previous.audio, current.audio, current.audio ? 'MIC_ENABLED' : 'MIC_DISABLED'],
    [previous.screen, current.screen, current.screen ? 'SCREEN_SHARE_STARTED' : 'SCREEN_SHARE_STOPPED'],
  ];

  for (const [before, after, type] of transitions) {
    if (before !== after) emit(room, connection, type, undefined, {}, deps);
  }
}

// ---------------------------------------------------------------------------
// Presenter baton (§17)
// ---------------------------------------------------------------------------

async function handlePresenterClaim(room: Room, connection: Connection, deps: HandlerDeps): Promise<void> {
  // Hosts and co-hosts may take the baton unilaterally. Anyone else needs
  // `presenter:claim`, which the capability engine only grants while a host's
  // explicit grant is active.
  const privileged = connection.role === 'HOST' || connection.role === 'CO_HOST';
  if (!privileged && !connection.can('presenter:claim')) {
    deny(connection, 'You need a host to make you presenter first.');
    return;
  }

  await room.setPresenter(connection.userId, connection.userId, connection.name);
  emit(room, connection, 'PRESENTER_STARTED', {
    type: 'user',
    id: connection.userId,
    label: connection.name,
  }, { selfClaimed: true }, deps);
}

async function handlePresenterRelease(room: Room, connection: Connection, deps: HandlerDeps): Promise<void> {
  if (!room.isPresenter(connection.userId)) return;

  await room.setPresenter(null, null);
  emit(room, connection, 'PRESENTER_STOPPED', {
    type: 'user',
    id: connection.userId,
    label: connection.name,
  }, { released: true }, deps);
}

async function handlePresenterGrant(
  room: Room,
  connection: Connection,
  targetUserId: string,
  deps: HandlerDeps,
): Promise<void> {
  if (!connection.can('presenter:grant')) {
    deny(connection, 'You cannot assign the presenter role.');
    return;
  }

  const target = room.connectionsForUser(targetUserId)[0];
  if (!target) {
    deny(connection, 'That person is not in the playground right now.');
    return;
  }

  await room.setPresenter(targetUserId, connection.userId, target.name);

  target.send({
    t: 'notification',
    notification: {
      id: createId('notification'),
      kind: 'presenter',
      title: 'You are now the presenter',
      body: `${connection.name} gave you presenter control.`,
      createdAt: Date.now(),
      severity: 'notice',
    },
  });

  emit(room, connection, 'PRESENTER_STARTED', {
    type: 'user',
    id: targetUserId,
    label: target.name,
  }, { grantedBy: connection.userId }, deps);
}

async function handlePresenterRevoke(room: Room, connection: Connection, deps: HandlerDeps): Promise<void> {
  if (!connection.can('presenter:revoke')) {
    deny(connection, 'You cannot take back presenter control.');
    return;
  }

  const previous = room.presenterState;
  if (!previous.userId) return;

  await room.setPresenter(null, null);
  emit(room, connection, 'PRESENTER_STOPPED', {
    type: 'user',
    id: previous.userId,
    label: previous.name,
  }, { revokedBy: connection.userId }, deps);
}

async function handlePresentationSet(
  room: Room,
  connection: Connection,
  active: boolean,
  deps: HandlerDeps,
): Promise<void> {
  if (!connection.can('presentation:present')) {
    deny(connection, 'You cannot start presentation mode.');
    return;
  }

  room.setPresentationActive(active);
  emit(room, connection, active ? 'PRESENTATION_STARTED' : 'PRESENTATION_STOPPED', undefined, {}, deps);
}

function handleFollowEnforce(
  room: Room,
  connection: Connection,
  enabled: boolean,
  deps: HandlerDeps,
): void {
  if (!connection.can('follow:enforce')) {
    deny(connection, 'You cannot control follow mode.');
    return;
  }

  room.setFollowEnforced(enabled);
  emit(room, connection, enabled ? 'FOLLOW_MODE_ENABLED' : 'FOLLOW_MODE_DISABLED', undefined, {}, deps);
}

async function handleEditingMode(
  room: Room,
  connection: Connection,
  rawMode: unknown,
  deps: HandlerDeps,
): Promise<void> {
  if (!connection.can('playground:settings:manage')) {
    deny(connection, 'You cannot change the editing mode.');
    return;
  }

  const parsed = editingModeSchema.safeParse(rawMode);
  if (!parsed.success) return;

  const previous = room.currentEditingMode;
  if (previous === parsed.data) return;

  await supabase.from('playgrounds').update({ editingMode: parsed.data }).eq('id', room.playgroundId);

  await room.setEditingMode(parsed.data, connection.userId);

  emit(room, connection, 'EDITING_MODE_CHANGED', { type: 'playground', id: room.playgroundId }, {
    from: previous,
    to: parsed.data,
  }, deps);
}

// ---------------------------------------------------------------------------
// Media requests (§15)
// ---------------------------------------------------------------------------

/**
 * A host *asks* a participant to enable a device.
 *
 * This is deliberately a request, not a command: the browser permission model
 * makes silently activating someone's camera impossible, and the product spec
 * requires an explicit prompt regardless. The server therefore only forwards
 * the ask and records the answer.
 */
function handleMediaRequest(
  room: Room,
  connection: Connection,
  message: Extract<ClientMessage, { t: 'media:request' }>,
  deps: HandlerDeps,
): void {
  if (!connection.can('comm:media:request')) {
    deny(connection, 'You cannot request someone’s camera or microphone.');
    return;
  }

  const parsed = mediaRequestSchema.safeParse({
    userId: message.userId,
    kind: message.kind,
    reason: message.reason,
  });
  if (!parsed.success) return;

  const targets = room.connectionsForUser(parsed.data.userId);
  if (targets.length === 0) {
    deny(connection, 'That person is not in the playground right now.');
    return;
  }

  pruneMediaRequests();

  const request: MediaRequest = {
    id: createId('session'),
    fromUserId: connection.userId,
    fromName: connection.name,
    toUserId: parsed.data.userId,
    kind: parsed.data.kind,
    expiresAt: Date.now() + MEDIA_REQUEST_TTL_MS,
  };
  mediaRequests.set(request.id, request);

  for (const target of targets) {
    target.send({
      t: 'media:request',
      requestId: request.id,
      fromUserId: connection.userId,
      fromName: connection.name,
      kind: request.kind,
      reason: parsed.data.reason,
      expiresAt: request.expiresAt,
    });
  }

  emit(room, connection, 'MEDIA_REQUESTED', {
    type: 'user',
    id: parsed.data.userId,
    label: targets[0]!.name,
  }, { kind: request.kind, reason: parsed.data.reason }, deps);
}

function handleMediaResponse(
  room: Room,
  connection: Connection,
  requestId: string,
  accepted: boolean,
  deps: HandlerDeps,
): void {
  const request = mediaRequests.get(requestId);
  if (!request) return;

  // Only the person asked may answer.
  if (request.toUserId !== connection.userId) {
    logger.warn('Media response from the wrong user', {
      requestId,
      expected: request.toUserId,
      actual: connection.userId,
    });
    return;
  }

  mediaRequests.delete(requestId);

  room.sendToUser(request.fromUserId, {
    t: 'media:request:result',
    userId: connection.userId,
    kind: request.kind,
    accepted,
  });

  if (!accepted) {
    emit(room, connection, 'MEDIA_REQUEST_DECLINED', {
      type: 'user',
      id: request.fromUserId,
      label: request.fromName,
    }, { kind: request.kind }, deps);
  }
}

/**
 * A host stops someone's publishing.
 *
 * The server tells the publisher to stop sending and updates presence so peers
 * drop the track. It cannot reach into the browser's media stack, so an
 * uncooperative client is handled by peers ignoring the track — which is why
 * the presence flag, not just the message, is authoritative for the UI.
 */
function handleForceMute(
  room: Room,
  connection: Connection,
  targetUserId: string,
  kind: 'audio' | 'video',
  deps: HandlerDeps,
): void {
  if (!connection.can('comm:mute:others')) {
    deny(connection, 'You cannot mute other participants.');
    return;
  }

  const targets = room.connectionsForUser(targetUserId);
  if (targets.length === 0) return;

  if (!outranks(connection.role, targets[0]!.role)) {
    deny(connection, 'You cannot mute someone at or above your role.');
    return;
  }

  for (const target of targets) {
    target.media = { ...target.media, [kind]: false };
    target.send({ t: 'media:force-muted', kind, byUserId: connection.userId });
    room.queuePresence(target, { media: target.media });
  }

  emit(room, connection, kind === 'audio' ? 'MIC_DISABLED' : 'CAMERA_DISABLED', {
    type: 'user',
    id: targetUserId,
    label: targets[0]!.name,
  }, { forcedBy: connection.userId }, deps);
}

async function handleParticipantRemove(
  room: Room,
  connection: Connection,
  targetUserId: string,
  deps: HandlerDeps,
): Promise<void> {
  if (!connection.can('comm:participant:remove')) {
    deny(connection, 'You cannot remove participants.');
    return;
  }

  const targets = room.connectionsForUser(targetUserId);
  if (targets.length === 0) {
    deny(connection, 'That person is not in the playground right now.');
    return;
  }

  if (!outranks(connection.role, targets[0]!.role)) {
    deny(connection, 'You cannot remove someone at or above your role.');
    return;
  }

  // Suspend the membership so the removal survives an immediate reconnect;
  // without this the client simply re-handshakes and walks back in.
  await supabase
    .from('playground_members')
    .update({ suspendedAt: new Date().toISOString() })
    .eq('playgroundId', room.playgroundId)
    .eq('userId', targetUserId);

  const targetName = targets[0]!.name;

  for (const target of targets) {
    target.send({ t: 'evicted', reason: `${connection.name} removed you from this playground.` });
    target.close(CLOSE_CODE.EVICTED, 'Removed by a host');
  }

  emit(room, connection, 'MEMBER_REMOVED', {
    type: 'user',
    id: targetUserId,
    label: targetName,
  }, { removedBy: connection.userId, via: 'realtime' }, deps);
}

// ---------------------------------------------------------------------------
// WebRTC signalling
// ---------------------------------------------------------------------------

/**
 * Relays an SDP offer/answer or ICE candidate to one peer.
 *
 * The server never inspects the payload — it is a signalling relay, not a
 * media server. It does enforce that both ends are in the same room, so a
 * connection cannot be used to reach an arbitrary user.
 */
function handleWebRtcSignal(
  room: Room,
  connection: Connection,
  message: Extract<ClientMessage, { t: 'webrtc' }>,
): void {
  if (typeof message.to !== 'string' || message.to.length === 0) return;

  // Publishing a stream requires the corresponding capability; answering does
  // not, or a viewer could never receive the teacher's video.
  if (message.signal.kind === 'offer') {
    const capability = message.signal.streamKind === 'screen' ? 'comm:screen:publish' : 'comm:video:publish';
    if (!connection.can(capability) && !connection.can('comm:audio:publish')) {
      deny(connection, 'You cannot publish media in this playground.');
      return;
    }
  }

  const delivered = room.sendToConnection(message.to, {
    t: 'webrtc',
    from: connection.connectionId,
    fromUserId: connection.userId,
    signal: message.signal,
  });

  if (!delivered) {
    // The peer vanished mid-negotiation; tell the sender so it can tear down
    // the half-open RTCPeerConnection instead of waiting for a timeout.
    connection.send({
      t: 'webrtc',
      from: message.to,
      fromUserId: '',
      signal: { kind: 'bye', reason: 'Peer disconnected' },
    });
  }
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

async function handleChat(
  room: Room,
  connection: Connection,
  message: Extract<ClientMessage, { t: 'chat' }>,
  deps: HandlerDeps,
): Promise<void> {
  if (!connection.can('chat:send')) {
    deny(connection, 'Chat is not available to you in this playground.');
    return;
  }

  if (!connection.allowChat()) {
    connection.send({ t: 'error', code: 'RATE_LIMITED', message: 'Slow down a little.', fatal: false });
    return;
  }

  const parsed = chatMessageSchema.safeParse({ body: message.body, toUserId: message.toUserId });
  if (!parsed.success) return;

  const chatMessage = {
    id: createId('chat'),
    userId: connection.userId,
    name: connection.name,
    avatarUrl: connection.avatarUrl,
    color: connection.color,
    body: parsed.data.body,
    sentAt: Date.now(),
    toUserId: parsed.data.toUserId ?? null,
  };

  if (chatMessage.toUserId) {
    room.sendToUser(chatMessage.toUserId, { t: 'chat', message: chatMessage });
    connection.send({ t: 'chat', message: chatMessage });
  } else {
    room.broadcast({ t: 'chat', message: chatMessage });
  }

  // Persisted for the session transcript; pruned by the retention policy.
  try {
    await supabase.from('chat_messages').insert({
      id: chatMessage.id,
      playgroundId: room.playgroundId,
      userId: connection.userId,
      body: chatMessage.body,
      toUserId: chatMessage.toUserId,
    });
  } catch (error) {
    logger.error('Failed to persist a chat message', error, { room: room.id });
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ROLE_RANK: Record<PlaygroundRole, number> = {
  VIEWER: 0,
  PARTICIPANT: 1,
  EDITOR: 2,
  CO_HOST: 3,
  HOST: 4,
};

function outranks(actor: PlaygroundRole, target: PlaygroundRole): boolean {
  return ROLE_RANK[actor] > ROLE_RANK[target];
}

function deny(connection: Connection, message: string): void {
  connection.send({ t: 'error', code: 'FORBIDDEN', message, fatal: false });
}

function emit(
  room: Room,
  connection: Connection,
  type: ActivityEventType,
  target?: { type: string; id: string | null; label?: string | null },
  metadata: Record<string, unknown> = {},
  deps?: HandlerDeps,
): void {
  const event = buildActivityEvent({
    type,
    source: 'realtime',
    organizationId: connection.organizationId,
    workspaceId: connection.workspaceId,
    playgroundId: connection.playgroundId,
    actor: {
      id: connection.userId,
      name: connection.name,
      avatarUrl: connection.avatarUrl,
      color: connection.color,
    },
    target: target as never,
    metadata: { ...metadata, room: room.id },
  });

  room.broadcast({ t: 'activity', event });
  deps?.emitActivity(event);
}
