'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import * as Y from 'yjs';
import type {
  ActivityEvent,
  Capability,
  ChatMessage,
  EditingMode,
  IceServerConfig,
  PlaygroundRole,
  PresenceUser,
  PresenterState,
  RealtimeNotification,
  ServerMessage,
} from '@playground/shared';
import { mintRealtimeToken } from '@/lib/actions/tenancy';
import { RealtimeClient, type ConnectionStatus } from './client';

/**
 * React bindings for the realtime client.
 *
 * The client itself is a plain object with an event emitter; these hooks
 * subscribe to it. Presence is stored in refs and surfaced through
 * `useSyncExternalStore` so a hundred cursors moving at 20 Hz do not each cause
 * a React re-render of the whole tree — only the components that actually read
 * presence re-render, and the canvas reads it directly in its render loop.
 */

export type RoomKindClient = 'playground' | 'document' | 'spreadsheet' | 'presentation' | 'code';

export interface UseRealtimeOptions {
  kind: RoomKindClient;
  entityId: string;
  /** Skip connecting (e.g. while an embedded editor is collapsed). */
  enabled?: boolean;
}

export interface RealtimeState {
  client: RealtimeClient | null;
  doc: Y.Doc | null;
  status: ConnectionStatus;
  self: PresenceUser | null;
  capabilities: Set<Capability>;
  role: PlaygroundRole | null;
  isPresenter: boolean;
  presenter: PresenterState | null;
  editingMode: EditingMode;
  iceServers: IceServerConfig[];
  meshVideoLimit: number;
  can: (capability: Capability) => boolean;
}

export function useRealtime({ kind, entityId, enabled = true }: UseRealtimeOptions): RealtimeState {
  const [client, setClient] = useState<RealtimeClient | null>(null);
  const [doc, setDoc] = useState<Y.Doc | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [self, setSelf] = useState<PresenceUser | null>(null);
  const [capabilities, setCapabilities] = useState<Set<Capability>>(new Set());
  const [presenter, setPresenter] = useState<PresenterState | null>(null);
  const [editingMode, setEditingMode] = useState<EditingMode>('OPEN');
  const [iceServers, setIceServers] = useState<IceServerConfig[]>([]);
  const [meshVideoLimit, setMeshVideoLimit] = useState(8);

  useEffect(() => {
    if (!enabled) return;

    const yDoc = new Y.Doc();
    const url = process.env.NEXT_PUBLIC_REALTIME_URL ?? 'ws://localhost:3001';

    const instance = new RealtimeClient({
      url,
      room: `${kind}:${entityId}`,
      doc: yDoc,
      getToken: async () => {
        const result = await mintRealtimeToken(kind, entityId);
        if (!result.ok) throw new Error(result.error);
        return result.data.token;
      },
    });

    const unsubscribers = [
      instance.on('status', setStatus),
      instance.on('hello', (hello) => {
        setSelf(hello.self);
        setCapabilities(new Set(hello.capabilities));
        setPresenter(hello.presenter);
        setEditingMode(hello.editingMode);
        setIceServers(hello.iceServers);
        setMeshVideoLimit(hello.meshVideoLimit);
      }),
      instance.on('access', (access) => {
        setCapabilities(new Set(access.capabilities));
        setSelf((current) =>
          current ? { ...current, role: access.role, isPresenter: access.isPresenter } : current,
        );
      }),
      instance.on('presenter', setPresenter),
      instance.on('editingMode', setEditingMode),
    ];

    setClient(instance);
    setDoc(yDoc);
    void instance.connect();

    return () => {
      for (const off of unsubscribers) off();
      instance.destroy();
      yDoc.destroy();
      setClient(null);
      setDoc(null);
    };
  }, [kind, entityId, enabled]);

  const can = useCallback((capability: Capability) => capabilities.has(capability), [capabilities]);

  return useMemo(
    () => ({
      client,
      doc,
      status,
      self,
      capabilities,
      role: self?.role ?? null,
      isPresenter: Boolean(self?.isPresenter),
      presenter,
      editingMode,
      iceServers,
      meshVideoLimit,
      can,
    }),
    [client, doc, status, self, capabilities, presenter, editingMode, iceServers, meshVideoLimit, can],
  );
}

// ---------------------------------------------------------------------------
// Presence
// ---------------------------------------------------------------------------

/**
 * Subscribes to the peer roster.
 *
 * `useSyncExternalStore` with a cached snapshot means React only re-renders
 * when the roster *identity* changes, and the cached array is stable between
 * updates — without that, every cursor frame would allocate a new array and
 * force a render.
 */
export function usePeers(client: RealtimeClient | null): PresenceUser[] {
  const snapshotRef = useRef<PresenceUser[]>([]);

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!client) return () => {};
      return client.on('peers', (peers) => {
        snapshotRef.current = peers;
        onStoreChange();
      });
    },
    [client],
  );

  const getSnapshot = useCallback(() => snapshotRef.current, []);
  const getServerSnapshot = useCallback(() => EMPTY_PEERS, []);

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

const EMPTY_PEERS: PresenceUser[] = [];

/**
 * Peers with a live cursor, excluding this connection.
 *
 * Returned as a ref rather than state: the canvas reads it inside its
 * requestAnimationFrame loop, where a React render per cursor move would be
 * pure waste.
 */
export function usePeerCursorsRef(client: RealtimeClient | null): React.RefObject<PresenceUser[]> {
  const ref = useRef<PresenceUser[]>([]);

  useEffect(() => {
    if (!client) {
      ref.current = [];
      return;
    }

    const off = client.on('peers', (peers) => {
      ref.current = peers.filter(
        (peer) => peer.connectionId !== client.myConnectionId && peer.cursor !== null,
      );
    });

    return off;
  }, [client]);

  return ref;
}

// ---------------------------------------------------------------------------
// Streams
// ---------------------------------------------------------------------------

/** Rolling buffer of activity events for the floating feed (§27). */
export function useActivityFeed(client: RealtimeClient | null, limit = 6): ActivityEvent[] {
  const [events, setEvents] = useState<ActivityEvent[]>([]);

  useEffect(() => {
    if (!client) return;
    return client.on('activity', (event) => {
      setEvents((current) => [...current.slice(-(limit - 1)), event]);
    });
  }, [client, limit]);

  return events;
}

export function useChat(client: RealtimeClient | null, limit = 200): ChatMessage[] {
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  useEffect(() => {
    if (!client) return;
    return client.on('chat', (message) => {
      setMessages((current) => [...current.slice(-(limit - 1)), message]);
    });
  }, [client, limit]);

  return messages;
}

export function useNotifications(client: RealtimeClient | null): RealtimeNotification[] {
  const [notifications, setNotifications] = useState<RealtimeNotification[]>([]);

  useEffect(() => {
    if (!client) return;
    return client.on('notification', (notification) => {
      setNotifications((current) => [notification, ...current].slice(0, 50));
    });
  }, [client]);

  return notifications;
}

/**
 * A pending "please turn on your camera" request (§15).
 *
 * Deliberately state, not an auto-action: the product rule is that a host can
 * only ever *ask*, and the participant answers. Nothing here touches
 * getUserMedia.
 */
export function useMediaRequest(client: RealtimeClient | null): {
  request: Extract<ServerMessage, { t: 'media:request' }> | null;
  accept: () => void;
  decline: () => void;
} {
  const [request, setRequest] = useState<Extract<ServerMessage, { t: 'media:request' }> | null>(null);

  useEffect(() => {
    if (!client) return;

    const offRequest = client.on('mediaRequest', (incoming) => setRequest(incoming));
    const offForce = client.on('forceMuted', () => setRequest(null));

    return () => {
      offRequest();
      offForce();
    };
  }, [client]);

  // A request that has expired should stop prompting.
  useEffect(() => {
    if (!request) return;
    const remaining = request.expiresAt - Date.now();
    if (remaining <= 0) {
      setRequest(null);
      return;
    }
    const timer = setTimeout(() => setRequest(null), remaining);
    return () => clearTimeout(timer);
  }, [request]);

  const accept = useCallback(() => {
    if (!request || !client) return;
    client.respondMedia(request.requestId, true);
    setRequest(null);
  }, [client, request]);

  const decline = useCallback(() => {
    if (!request || !client) return;
    client.respondMedia(request.requestId, false);
    setRequest(null);
  }, [client, request]);

  return { request, accept, decline };
}

// ---------------------------------------------------------------------------
// Save status (§55)
// ---------------------------------------------------------------------------

export type SaveStatus = 'saved' | 'saving' | 'offline' | 'reconnecting';

/**
 * Derives the subtle save indicator.
 *
 * "Saving" is inferred from local document activity rather than from a server
 * acknowledgement: the CRDT guarantees the change is durable locally the moment
 * it is made, and the realtime server persists on a debounce. Claiming "Saved"
 * only after a round-trip would make an offline edit look lost when it is not.
 */
export function useSaveStatus(doc: Y.Doc | null, status: ConnectionStatus): SaveStatus {
  const [dirty, setDirty] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!doc) return;

    const onUpdate = (_update: Uint8Array, origin: unknown) => {
      if (origin === 'server' || origin === 'storage') return;
      setDirty(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setDirty(false), 1200);
    };

    doc.on('update', onUpdate);
    return () => {
      doc.off('update', onUpdate);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [doc]);

  if (status === 'offline' || status === 'evicted') return 'offline';
  if (status === 'reconnecting' || status === 'connecting') return 'reconnecting';
  return dirty ? 'saving' : 'saved';
}
