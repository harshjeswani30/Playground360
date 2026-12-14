// Must stay first: loads `.env` before `@playground/db` builds its client.
import './load-env.js';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  CLOSE_CODE,
  REALTIME_BUDGET,
  safeJsonParse,
  type ClientMessage,
} from '@playground/shared';
import { checkDatabase } from '@playground/db';
import { assertConfig, config } from './config.js';
import { logger } from './logger.js';
import { createPubSub } from './pubsub.js';
import { RoomManager } from './room-manager.js';
import { Connection } from './connection.js';
import { authenticate, iceServersFor, refreshConnectionAccess, type AuthSuccess } from './auth.js';
import { handleClientMessage } from './handlers.js';
import { ActivitySink } from './activity-sink.js';

/**
 * The realtime server.
 *
 * One HTTP server serving two things: a small health/metrics surface for
 * operations, and the WebSocket upgrade path that carries all collaboration
 * traffic. Authentication happens during the upgrade, so an unauthorised client
 * never reaches the room layer at all.
 */

assertConfig();

const pubsub = createPubSub();
const activitySink = new ActivitySink();

const roomManager = new RoomManager({
  pubsub,
  emitActivity: (event) => activitySink.ingest(event),
  refreshAccess: async (connection) => {
    const room = roomManager.get(connection.room);
    await refreshConnectionAccess(connection, room?.isPresenter(connection.userId) ?? false);
  },
});

// ---------------------------------------------------------------------------
// HTTP surface
// ---------------------------------------------------------------------------

const httpServer = createServer(async (request: IncomingMessage, response: ServerResponse) => {
  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);

  if (url.pathname === '/health') {
    const database = await checkDatabase();
    const healthy = database.ok && pubsub.healthy();

    response.writeHead(healthy ? 200 : 503, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify({
        status: healthy ? 'ok' : 'degraded',
        uptimeSeconds: Math.floor(process.uptime()),
        rooms: roomManager.size,
        connections: roomManager.totalConnections,
        pubsub: { kind: pubsub.kind, healthy: pubsub.healthy() },
        database,
      }),
    );
    return;
  }

  if (url.pathname === '/metrics') {
    // Plain-text Prometheus exposition, so no client library is needed.
    const stats = roomManager.stats();
    const activity = activitySink.stats();

    const lines = [
      '# HELP playground_realtime_rooms Number of live rooms',
      '# TYPE playground_realtime_rooms gauge',
      `playground_realtime_rooms ${stats.rooms}`,
      '# HELP playground_realtime_connections Number of open connections',
      '# TYPE playground_realtime_connections gauge',
      `playground_realtime_connections ${stats.connections}`,
      '# HELP playground_activity_buffered Buffered activity events',
      '# TYPE playground_activity_buffered gauge',
      `playground_activity_buffered ${activity.buffered}`,
      '# HELP playground_activity_dropped Activity events shed under pressure',
      '# TYPE playground_activity_dropped counter',
      `playground_activity_dropped ${activity.dropped}`,
    ];

    response.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
    response.end(`${lines.join('\n')}\n`);
    return;
  }

  response.writeHead(404, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ error: 'Not found' }));
});

// ---------------------------------------------------------------------------
// WebSocket upgrade
// ---------------------------------------------------------------------------

const wss = new WebSocketServer({
  noServer: true,
  // Compression is disabled deliberately: Yjs updates are already compact
  // binary, and permessage-deflate adds measurable CPU and latency per frame
  // for a negligible size win.
  perMessageDeflate: false,
  maxPayload: config.maxMessageBytes,
});

httpServer.on('upgrade', (request, socket, head) => {
  void (async () => {
    const result = await authenticate(request);

    if (!result.ok) {
      logger.debug('Rejected an upgrade', { reason: result.failure.reason });
      // A 401 before the upgrade completes is clearer to the client than an
      // accept-then-close, and avoids allocating a WebSocket at all.
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      void onConnection(ws, result.value);
    });
  })().catch((error) => {
    logger.error('Upgrade handling failed', error);
    socket.destroy();
  });
});

async function onConnection(ws: WebSocket, auth: AuthSuccess): Promise<void> {
  /**
   * Buffer frames that arrive during setup.
   *
   * The client sends its Yjs sync step 1 as soon as the socket opens, but the
   * server still has to resolve the room and load the document first. Without
   * this queue that first frame lands before any 'message' listener exists and
   * is silently dropped — which shows up as a client that connects fine but
   * never receives existing content.
   */
  const earlyFrames: { data: Buffer | ArrayBuffer | Buffer[]; isBinary: boolean }[] = [];
  let ready = false;

  ws.on('message', (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
    if (!ready) {
      // Bounded, so a client cannot use the setup window to buffer unboundedly.
      if (earlyFrames.length < 64) earlyFrames.push({ data, isBinary });
      return;
    }
    handleFrame(data, isBinary);
  });

  let handleFrame: (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => void = () => {};

  const resolved = await roomManager.resolveRoom(auth.room);
  if (!resolved) {
    ws.close(CLOSE_CODE.ROOM_NOT_FOUND, 'Room not found');
    return;
  }

  const room = await roomManager.acquire(auth.room, resolved.playgroundId, resolved.editingMode);
  if (!room) {
    ws.close(CLOSE_CODE.ROOM_NOT_FOUND, 'Room could not be opened');
    return;
  }

  const connection = new Connection({
    socket: ws,
    connectionId: auth.connectionId,
    userId: auth.claims.sub,
    name: auth.name,
    avatarUrl: auth.avatarUrl,
    color: auth.color,
    role: auth.role,
    capabilities: auth.capabilities,
    playgroundId: auth.playgroundId,
    workspaceId: auth.workspaceId,
    organizationId: auth.organizationId,
    room: auth.room,
  });

  const log = logger.child({ room: auth.room, userId: connection.userId, connectionId: connection.connectionId });

  handleFrame = (data, isBinary) => {
    connection.lastSeenAt = Date.now();

    if (isBinary) {
      room.handleBinary(connection, toUint8Array(data));
      return;
    }

    if (!connection.allowControl()) {
      connection.send({
        t: 'error',
        code: 'RATE_LIMITED',
        message: 'Too many requests. Slowing down.',
        fatal: false,
      });
      return;
    }

    const text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
    if (text.length > 64 * 1024) {
      connection.close(CLOSE_CODE.MESSAGE_TOO_LARGE, 'Control message too large');
      return;
    }

    const parsed = safeJsonParse<ClientMessage>(text);
    if (!parsed || typeof parsed.t !== 'string') {
      connection.send({ t: 'error', code: 'BAD_MESSAGE', message: 'Malformed message', fatal: false });
      return;
    }

    handleClientMessage(room, connection, parsed, { emitActivity: (event) => activitySink.ingest(event) }).catch(
      (error) => log.error('Message handler failed', error, { type: parsed.t }),
    );
  };

  await room.join(connection);

  connection.send({
    t: 'hello',
    connectionId: connection.connectionId,
    self: connection.toPresence(room.isPresenter(connection.userId)),
    capabilities: [...connection.capabilities],
    editingMode: room.currentEditingMode,
    presenter: room.presenterState,
    peers: room.peers(connection.connectionId),
    serverTime: Date.now(),
    iceServers: iceServersFor(connection.userId),
    limits: {
      maxMessageBytes: config.maxMessageBytes,
      presenceHz: REALTIME_BUDGET.presenceHz,
      meshVideoLimit: config.meshVideoLimit,
    },
  });

  // Drain anything that arrived while the room was loading.
  ready = true;
  for (const frame of earlyFrames) handleFrame(frame.data, frame.isBinary);
  earlyFrames.length = 0;

  log.info('Connection established', { role: connection.role, peers: room.size - 1 });

  ws.on('pong', () => {
    connection.lastPongAt = Date.now();
    connection.lastSeenAt = Date.now();
  });

  ws.on('close', (code) => {
    void room.leave(connection).then(() => roomManager.scheduleIdleCheck(auth.room));
    log.info('Connection closed', { code, durationMs: Date.now() - connection.connectedAt });
  });

  ws.on('error', (error) => {
    log.warn('Socket error', { error: error.message });
  });
}

function toUint8Array(data: Buffer | ArrayBuffer | Buffer[]): Uint8Array {
  if (Buffer.isBuffer(data)) return new Uint8Array(data);
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data));
  return new Uint8Array(data);
}

// ---------------------------------------------------------------------------
// Heartbeat
// ---------------------------------------------------------------------------

/**
 * Server-driven ping.
 *
 * A TCP connection can stay open long after the peer has vanished (laptop lid
 * closed, network switched); without this the room would keep a ghost
 * participant and their cursor forever.
 */
const heartbeat = setInterval(() => {
  for (const client of wss.clients) {
    if (client.readyState === client.OPEN) {
      try {
        client.ping();
      } catch {
        // Socket is going away; the close handler will clean up.
      }
    }
  }
}, REALTIME_BUDGET.pingIntervalMs);

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

activitySink.start();
roomManager.start();

httpServer.listen(config.port, () => {
  logger.info('Realtime server listening', {
    port: config.port,
    pubsub: pubsub.kind,
    nodeId: pubsub.nodeId,
    env: config.nodeEnv,
  });
});

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info('Shutting down', { signal });
  clearInterval(heartbeat);

  // Stop accepting new work, then drain: rooms save their documents and the
  // activity sink flushes, so a deploy does not lose the last few seconds.
  httpServer.close();

  const drain = Promise.all([
    roomManager.shutdown('Server shutting down'),
    activitySink.stop(),
  ]);

  const timeout = new Promise<void>((resolve) => setTimeout(resolve, 15_000));
  await Promise.race([drain, timeout]);

  for (const client of wss.clients) {
    try {
      client.close(CLOSE_CODE.GOING_AWAY, 'Server shutting down');
    } catch {
      // Already closed.
    }
  }

  // supabase-js manages its own HTTP keep-alive; nothing to disconnect.
  await Promise.allSettled([pubsub.close()]);

  logger.info('Shutdown complete');

  // Skipped when the server is embedded in a test runner, which owns the
  // process lifecycle itself.
  if (process.env.VITEST !== 'true') process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejection', reason);
});

process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception — shutting down', error);
  void shutdown('uncaughtException');
});
