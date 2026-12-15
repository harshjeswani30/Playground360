'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Capability,
  FileObject,
  ObjectAnimation,
  PlaygroundRole,
  PlaygroundSettings,
} from '@playground/shared';
import type * as Y from 'yjs';
import { useRealtime, useActivityFeed, useMediaRequest, useSaveStatus } from '@/lib/realtime/hooks';
import type { RealtimeClient, ConnectionStatus } from '@/lib/realtime/client';
import { WebRtcMesh } from '@/lib/realtime/webrtc-mesh';
import { getDownloadUrlAction, getEmbedUrlAction } from '@/lib/actions/files';
import { createAppAction } from '@/lib/actions/apps';
import { createExternalResourceAction, listConnectionsAction } from '@/lib/actions/integrations';
import type { ConnectionSummary } from '@/lib/integrations/connections';
import { uploadFile } from '@/lib/upload-flow';
import { FolderIcon } from '@/components/ui/icons';
import { useCanvasController, type CanvasContextMenuEvent } from './use-canvas-controller';
import { CanvasSurface } from './canvas-surface';
import { Toolbar } from './toolbar';
import { TopBar, SessionControls } from './top-bar';
import { CatchUp } from './catch-up';
import { FocusTimer, HistoryPill, ShareButton, SpacesSwitcher } from './v2-chrome';
import { draftOnCanvasAction } from '@/lib/actions/ai-draft';
import { ZoomControls } from './zoom-controls';
import { PresenceBar } from './presence-bar';
import { ActivityFeed } from './activity-feed';
import { MediaRequestPrompt } from './media-request-prompt';
import { CommandPalette } from './command-palette';
import { MediaDock } from './media-dock';
import { ChatPanel, ChatToggleButton } from './chat-panel';
import { FileManager } from './file-manager';
import { TextEditorOverlay } from './text-editor-overlay';
import { AppWindow, useOpenApps } from '@/components/editors/app-window';
import { ExternalResourceWindow } from '@/components/editors/external-resource-window';
import { CanvasContextMenu, type ContextMenuEntry } from './canvas-context-menu';
import { removeResourceAction, syncResourceAction } from '@/lib/actions/integrations';
import {
  BringForwardIcon,
  ClipboardIcon,
  CopyIcon,
  CutIcon,
  DuplicateIcon,
  ExternalLinkIcon,
  FitIcon,
  GroupIcon,
  LinkIcon,
  LockIcon,
  PlayIcon,
  RefreshIcon,
  SendBackwardIcon,
  StickyIcon,
  TextIcon,
  TrashIcon,
  UngroupIcon,
  UnlockIcon,
} from '@/components/ui/icons';
import {
  NewResourceDialog,
  rememberedChoice,
  rememberChoice,
  type CreateKind,
} from './new-resource-dialog';
import { AttachLinkDialog } from './attach-link-dialog';
import { Tooltip, useToast } from '@/components/ui/primitives';
import type { CanvasObject, ExternalResourceObject } from '@playground/shared';

export interface PlaygroundMember {
  id: string;
  name: string;
  image: string | null;
  color: string;
  role: PlaygroundRole;
}

export interface PlaygroundShellProps {
  playground: {
    id: string;
    name: string;
    kind: string;
    workspaceId: string;
    archived: boolean;
    aiSupervisionEnabled: boolean;
    /** Owner-controlled display of the standing supervision notice; hidden by default. */
    showSupervisionNotice: boolean;
  };
  settings: PlaygroundSettings;
  viewer: { id: string; name: string; image: string | null; color: string; role: PlaygroundRole };
  members: PlaygroundMember[];
  initialCapabilities: Capability[];
}

/**
 * The playground shell.
 *
 * Structure follows §2 and §14: the canvas fills the viewport and everything
 * else floats *above* it. There are no permanent side panels, and no overlay
 * ever reduces the drawing area — they are all viewport-anchored and
 * dismissible, so zooming and panning never move them.
 */
export function PlaygroundShell({
  playground,
  settings,
  viewer,
  members,
  initialCapabilities,
}: PlaygroundShellProps) {
  const toast = useToast();

  const realtime = useRealtime({ kind: 'playground', entityId: playground.id });
  const { client, doc, status } = realtime;

  // Until the socket delivers `hello`, fall back to the server-rendered
  // capability set so the UI is correct on first paint rather than briefly
  // showing a read-only toolbar to a host.
  const capabilities = useMemo(
    () => (realtime.capabilities.size > 0 ? realtime.capabilities : new Set(initialCapabilities)),
    [realtime.capabilities, initialCapabilities],
  );

  const can = useCallback((capability: Capability) => capabilities.has(capability), [capabilities]);
  const canWrite = can('object:create') || can('object:update');

  if (!doc) {
    return (
      <div className="flex h-screen items-center justify-center bg-[var(--color-paper)]">
        <p className="text-sm text-[var(--color-ink-soft)]">Opening playground…</p>
      </div>
    );
  }

  return (
    <PlaygroundRoom
      playground={playground}
      settings={settings}
      viewer={viewer}
      members={members}
      can={can}
      client={client}
      doc={doc}
      status={status}
    />
  );
}

/**
 * Everything that needs the live Yjs document.
 *
 * Split out of the shell so its hooks only mount once `doc` exists — hooks
 * cannot be conditional, so a null-tolerant controller would push null checks
 * through every mutation path instead.
 */
function PlaygroundRoom({
  playground,
  settings,
  viewer,
  members,
  can,
  client,
  doc,
  status,
}: {
  playground: PlaygroundShellProps['playground'];
  settings: PlaygroundSettings;
  viewer: PlaygroundShellProps['viewer'];
  members: PlaygroundMember[];
  can: (capability: Capability) => boolean;
  client: RealtimeClient | null;
  doc: Y.Doc;
  status: ConnectionStatus;
}) {
  const toast = useToast();
  const [editingObject, setEditingObject] = useState<CanvasObject | null>(null);

  const [paletteOpen, setPaletteOpen] = useState(false);
  // Takes the document so an open window always reflects the live object: a
  // rename made here, or by anyone else, reaches its title bar.
  const openApps = useOpenApps(doc);

  const [connections, setConnections] = useState<ConnectionSummary[]>([]);
  const [pendingCreate, setPendingCreate] = useState<CreateKind | null>(null);
  const [creating, setCreating] = useState(false);
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);

  /**
   * Which providers this user has connected in this workspace.
   *
   * Fetched once per mount rather than on every create click: the answer
   * changes only when the user connects or disconnects an account, and a
   * round-trip inside a click handler would add visible latency to creating a
   * document.
   */
  useEffect(() => {
    let cancelled = false;

    void listConnectionsAction(playground.workspaceId).then((result) => {
      if (cancelled || !result.ok) return;
      setConnections(result.data);
    });

    return () => {
      cancelled = true;
    };
  }, [playground.workspaceId]);

  const canWrite = can('object:create') || can('object:update');
  const presenter = client?.currentPresenter ?? null;

  const canvas = useCanvasController({
    doc,
    client,
    userId: viewer.id,
    canWrite: canWrite && !playground.archived,
    background: settings.background,
    snapEnabled: settings.snapEnabled,
    gridEnabled: settings.gridEnabled,
    // File cards open their uploaded bytes rather than a window of their own,
    // so they never enter the open-apps list.
    onOpenApp: (object) => {
      if (object.type === 'file') {
        void openFileObject(object as FileObject);
        return;
      }
      openApps.open(object);
    },
    onCreateApp: (kind) => void handleCreateApp(kind),
    onEditText: setEditingObject,
    onContextMenu: (event) => setContextMenu(event),
  });

  /**
   * The animation on the current selection, for the toolbar's Animate button.
   * Read from the first selected object: mixed selections show the first
   * object's animation, and Apply overwrites every selected object anyway.
   */
  const selectionAnimation = useMemo(() => {
    const id = canvas.selection[0];
    if (!id) return null;
    const object = canvas.selectionObjects.find((candidate) => candidate.id === id);
    const animation = (object as { animation?: ObjectAnimation | null } | undefined)?.animation;
    if (!animation) return null;
    return {
      preset: animation.preset,
      durationMs: animation.durationMs,
      delayMs: animation.delayMs,
    };
  }, [canvas.selection, canvas.selectionObjects]);

  const activity = useActivityFeed(client, 6);
  const mediaRequest = useMediaRequest(client);
  const saveStatus = useSaveStatus(doc, status);

  // The WebRTC mesh lives only while the room is mounted; it is created once
  // the client has delivered ICE servers in its hello.
  const [mesh, setMesh] = useState<WebRtcMesh | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<CanvasContextMenuEvent | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  /**
   * One entry point for creating anything, shared by the toolbar's quick-create
   * buttons, the command palette and the canvas placement tools.
   *
   * The rule is that creating never produces a blank intermediate object. The
   * user picks a kind; we either create a real document in their own Google or
   * Microsoft account, or a Playground document, and place *that*.
   *
   * When an integration is connected the choice is offered once and then
   * remembered, so the second spreadsheet onwards is a single click.
   */
  const canvasApiRef = useRef<ReturnType<typeof useCanvasController> | null>(null);

  const handleCreateApp = useCallback(
    async (kind: 'document' | 'spreadsheet' | 'presentation' | 'code', template?: string) => {
      // Code workspaces have no third-party equivalent — Google and Microsoft
      // do not host an embeddable collaborative IDE — so they stay native and
      // never show a chooser that would have only one real option. A template
      // is passed straight through: it decides the starter files.
      if (kind === 'code') {
        await handleCreateNative('code', false, template);
        return;
      }

      const external = availableExternalProviders(kind, connections);

      if (external.length === 0) {
        await handleCreateNative(kind);
        return;
      }

      const remembered = rememberedChoice();
      if (remembered?.source === 'native') {
        await handleCreateNative(kind);
        return;
      }
      if (remembered?.source === 'provider' && external.includes(remembered.provider!)) {
        await handleCreateInProvider(kind, remembered.provider!, false);
        return;
      }

      setPendingCreate(kind);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [playground.id, toast, connections],
  );

  const handleCreateNative = useCallback(
    async (
      kind: 'document' | 'spreadsheet' | 'presentation' | 'code',
      remember = false,
      template?: string,
    ) => {
      setCreating(true);
      const result = await createAppAction(playground.id, kind, { template });
      setCreating(false);
      setPendingCreate(null);

      if (!result.ok) {
        toast.error(result.error);
        return;
      }

      if (remember) rememberChoice({ source: 'native' });
      canvasApiRef.current?.createAppObject(kind, result.data.appId, result.data.title);
    },
    [playground.id, toast],
  );

  /**
   * Creates a real document in the user's own provider account.
   *
   * The card that lands on the canvas references that document — it is not a
   * copy, and nothing about it is simulated. Google and Microsoft both refuse
   * to let their editors be framed, which is why the card's Open action hands
   * over to the real product instead of opening an in-canvas editor.
   */
  const handleCreateInProvider = useCallback(
    async (
      kind: 'document' | 'spreadsheet' | 'presentation',
      provider: string,
      remember: boolean,
    ) => {
      setCreating(true);
      const result = await createExternalResourceAction({
        playgroundId: playground.id,
        provider,
        resourceType: kind,
        name: defaultExternalName(kind),
      });
      setCreating(false);
      setPendingCreate(null);

      if (!result.ok) {
        toast.error(result.error);
        return;
      }

      if (remember) rememberChoice({ source: 'provider', provider });
      canvasApiRef.current?.createExternalObject(result.data.canvasData);
      toast.success(`Created in ${result.data.providerName}. Double-click the card to open it.`);
    },
    [playground.id, toast],
  );
  useEffect(() => {
    canvasApiRef.current = canvas;
  });

  // ---- v2: spaces, catch-up and Ask AI -------------------------------------

  /** 'all' or the id of the top-level frame ("space") the camera is on. */
  const [activeSpace, setActiveSpace] = useState<string>('all');
  const framesRef = useRef(canvas.frames);
  framesRef.current = canvas.frames;
  /** While a tab-initiated flight runs, the tab the user picked stays lit. */
  const spaceLockUntilRef = useRef(0);

  // The active tab follows the camera: the frame under the middle of the view,
  // or "Everything" when the view takes in several frames, or none.
  useEffect(() => {
    const id = window.setInterval(() => {
      const api = canvasApiRef.current;
      if (!api || performance.now() < spaceLockUntilRef.current) return;
      const viewport = api.viewport();
      if (viewport.width <= 0 || viewport.zoom <= 0) return;
      const view = {
        x: viewport.x,
        y: viewport.y,
        width: viewport.width / viewport.zoom,
        height: viewport.height / viewport.zoom,
      };
      const centre = { x: view.x + view.width / 2, y: view.y + view.height / 2 };
      const frames = framesRef.current;
      const framesInView = frames.filter((frame) => {
        const x = frame.x + frame.width / 2;
        const y = frame.y + frame.height / 2;
        return x >= view.x && x <= view.x + view.width && y >= view.y && y <= view.y + view.height;
      }).length;
      const under = frames.find(
        (frame) =>
          centre.x >= frame.x &&
          centre.x <= frame.x + frame.width &&
          centre.y >= frame.y &&
          centre.y <= frame.y + frame.height,
      );
      const next = framesInView > 1 || !under ? 'all' : under.id;
      setActiveSpace((current) => (current === next ? current : next));
    }, 350);
    return () => window.clearInterval(id);
  }, []);

  const selectSpace = useCallback((id: string) => {
    const api = canvasApiRef.current;
    if (!api) return;
    setActiveSpace(id);
    spaceLockUntilRef.current = performance.now() + 1400;

    if (id === 'all') {
      const pool = api.getObjects().filter((object) => !object.hidden);
      if (pool.length === 0) return;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const object of pool) {
        minX = Math.min(minX, object.x);
        minY = Math.min(minY, object.y);
        maxX = Math.max(maxX, object.x + object.width);
        maxY = Math.max(maxY, object.y + object.height);
      }
      api.flyToRect(
        { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
        { padding: 120, maxZoom: 1 },
      );
      return;
    }

    // Leave room above for the frame's name and the top bar, and below for
    // the dock, so the whole space reads clearly once the flight lands.
    const frame = framesRef.current.find((candidate) => candidate.id === id);
    if (frame) {
      api.flyToRect(
        { x: frame.x, y: frame.y - 90, width: frame.width, height: frame.height + 150 },
        { padding: 90, maxZoom: 1.15 },
      );
    }
  }, []);

  // Catch-up compares against synced data, so it waits for the connection.
  const [docReady, setDocReady] = useState(false);
  useEffect(() => {
    if (status === 'connected') setDocReady(true);
  }, [status]);

  // The opening moment: once the board has synced, glide to frame its content
  // (once per visit). Skipped when the viewer is following a presenter.
  const openedRef = useRef(false);
  useEffect(() => {
    if (!docReady || openedRef.current) return;
    const timer = window.setTimeout(() => {
      openedRef.current = true;
      if (canvasApiRef.current?.isFollowing) return;
      selectSpace('all');
    }, 450);
    return () => window.clearTimeout(timer);
  }, [docReady, selectSpace]);

  const canAskAi = canWrite && !playground.archived && can('object:create');
  const activeSpaceName =
    activeSpace === 'all'
      ? null
      : (canvas.frames.find((frame) => frame.id === activeSpace)?.name ?? null);
  const aiSuggestions = activeSpaceName
    ? [
        `Brainstorm ideas for ${activeSpaceName}`,
        `Turn ${activeSpaceName} into next steps`,
        `Summarize ${activeSpaceName}`,
      ]
    : ['Brainstorm ideas for this board', 'Plan the next steps', 'Summarize what is here'];

  const askAi = useCallback(
    async (prompt: string): Promise<boolean> => {
      const api = canvasApiRef.current;
      if (!api) return false;

      const result = await draftOnCanvasAction({
        playgroundId: playground.id,
        prompt,
        context: boardContext(api),
      });
      if (!result.ok) {
        toast.error(result.error);
        return false;
      }

      const frameId = api.insertDraft(result.data);
      if (!frameId) {
        toast.error('You can view this playground but not add to it.');
        return false;
      }
      const frame = api.getObjects().find((object) => object.id === frameId);
      if (frame) api.flyToRect(frame, { padding: 120, maxZoom: 1 });

      toast.toast({
        kind: 'success',
        message: `Added ${result.data.notes.length} notes to ${result.data.title}.`,
        action: { label: 'Undo', onClick: () => canvasApiRef.current?.undo() },
      });
      return true;
    },
    [playground.id, toast],
  );

  /**
   * Context menu contents.
   *
   * Assembled here rather than inside the menu component because only the
   * shell knows what the surrounding state is — which capabilities the viewer
   * holds, whether the clipboard has anything in it, and whether the target is
   * an app window, an external resource or a plain shape.
   *
   * Every shortcut shown is one the canvas keyboard handler actually
   * implements. A menu that advertises keys that do nothing is worse than a
   * menu with no shortcut column at all.
   */
  const contextMenuEntries = useMemo((): ContextMenuEntry[] => {
    if (!contextMenu) return [];

    const { object, selection } = contextMenu;
    const count = selection.length;
    const writable = canWrite && !playground.archived;

    const entries: ContextMenuEntry[] = [];
    const mod = '⌘';

    if (object) {
      const target = object;

      // --- what the target is -------------------------------------------
      if (target.type === 'external') {
        const resource = target as ExternalResourceObject;
        entries.push(
          {
            id: 'open',
            label: `Open in ${resource.providerName}`,
            icon: <ExternalLinkIcon size={14} />,
            onSelect: () => openApps.open(target),
          },
          {
            id: 'copy-link',
            label: 'Copy link',
            icon: <LinkIcon size={14} />,
            disabled: !resource.externalUrl,
            onSelect: () => {
              void navigator.clipboard
                .writeText(resource.externalUrl)
                .then(() => toast.success('Link copied.'))
                .catch(() => toast.error('Could not copy the link.'));
            },
          },
          {
            id: 'sync',
            label: 'Sync from provider',
            icon: <RefreshIcon size={14} />,
            onSelect: () => {
              void syncResourceAction(resource.resourceId).then((result) => {
                if (!result.ok) {
                  toast.error(result.error);
                  return;
                }
                canvasApiRef.current?.updateExternalObject(resource.resourceId, {
                  name: result.data.name,
                  ownerName: result.data.ownerName,
                  stale: Boolean(result.data.syncError),
                });
                toast.success(`Updated from ${resource.providerName}.`);
              });
            },
          },
          'separator',
        );
      }

      if (isAppObjectType(target.type)) {
        entries.push(
          {
            id: 'open-app',
            label: 'Open',
            icon: <PlayIcon size={14} />,
            onSelect: () => openApps.open(target),
          },
          {
            id: 'rename-app',
            label: 'Rename',
            icon: <TextIcon size={14} />,
            disabled: !writable,
            onSelect: () => openApps.open(target),
          },
          'separator',
        );
      }

      if (target.type === 'text' || target.type === 'sticky') {
        entries.push(
          {
            id: 'edit-text',
            label: 'Edit text',
            icon: <TextIcon size={14} />,
            shortcut: 'Enter',
            disabled: !writable,
            onSelect: () => setEditingObject(target),
          },
          'separator',
        );
      }

      // --- clipboard ------------------------------------------------------
      entries.push(
        {
          id: 'cut',
          label: 'Cut',
          icon: <CutIcon size={14} />,
          shortcut: `${mod}X`,
          disabled: !writable,
          onSelect: () => canvas.cutSelection(),
        },
        {
          id: 'copy',
          label: 'Copy',
          icon: <CopyIcon size={14} />,
          shortcut: `${mod}C`,
          onSelect: () => canvas.copySelection(),
        },
      );

      // --- z-order --------------------------------------------------------
      entries.push(
        'separator',
        {
          id: 'front',
          label: 'Bring to front',
          icon: <BringForwardIcon size={14} />,
          disabled: !writable,
          onSelect: () => canvas.bringToFront(),
        },
        {
          id: 'back',
          label: 'Send to back',
          icon: <SendBackwardIcon size={14} />,
          disabled: !writable,
          onSelect: () => canvas.sendToBack(),
        },
        'separator',
      );

      // --- arrange --------------------------------------------------------
      if (count > 1) {
        entries.push({
          id: 'group',
          label: 'Group selection',
          icon: <GroupIcon size={14} />,
          shortcut: `${mod}G`,
          disabled: !writable,
          onSelect: () => canvas.groupSelection(),
        });
      }

      entries.push({
        id: hasGroup(target) ? 'ungroup' : 'lock',
        label: hasGroup(target) ? 'Ungroup' : target.locked ? 'Unlock' : 'Lock',
        icon: hasGroup(target) ? (
          <UngroupIcon size={14} />
        ) : target.locked ? (
          <UnlockIcon size={14} />
        ) : (
          <LockIcon size={14} />
        ),
        disabled: !writable,
        onSelect: () =>
          hasGroup(target) ? canvas.ungroupSelection() : canvas.lockSelection(!target.locked),
      });

      entries.push(
        'separator',
        {
          id: 'duplicate',
          label: 'Duplicate',
          icon: <DuplicateIcon size={14} />,
          shortcut: `${mod}D`,
          disabled: !writable,
          onSelect: () => canvas.duplicateSelection(),
        },
        {
          id: 'delete',
          label: 'Delete',
          icon: <TrashIcon size={14} />,
          shortcut: '⌫',
          danger: true,
          disabled: !writable,
          onSelect: () => canvas.deleteSelection(),
        },
      );

      if (target.type === 'external') {
        const resource = target as ExternalResourceObject;
        entries.push('separator', {
          id: 'remove-resource',
          label: 'Remove from playground',
          detail: 'The original file is not deleted',
          icon: <TrashIcon size={14} />,
          danger: true,
          disabled: !can('integration:resource:remove'),
          onSelect: () => {
            void removeResourceAction({ resourceId: resource.resourceId }).then((result) => {
              if (!result.ok) {
                toast.error(result.error);
                return;
              }
              canvas.deleteSelection();
              toast.success('Removed from this playground.');
            });
          },
        });
      }
    } else {
      // --- empty canvas ---------------------------------------------------
      entries.push(
        {
          id: 'paste',
          label: 'Paste',
          icon: <ClipboardIcon size={14} />,
          shortcut: `${mod}V`,
          disabled: !writable || !canvas.canPaste,
          detail: canvas.canPaste ? undefined : 'Nothing copied yet',
          onSelect: () => canvas.paste(),
        },
        'separator',
        {
          id: 'sticky',
          label: 'Add sticky note',
          icon: <StickyIcon size={14} />,
          disabled: !writable,
          onSelect: () => canvas.createObjectAt('sticky', contextMenu.world),
        },
        {
          id: 'text',
          label: 'Add text',
          icon: <TextIcon size={14} />,
          disabled: !writable,
          onSelect: () => canvas.createObjectAt('text', contextMenu.world),
        },
        'separator',
        {
          id: 'select-all',
          label: 'Select all',
          icon: <GroupIcon size={14} />,
          shortcut: `${mod}A`,
          onSelect: () => canvas.selectAll(),
        },
        {
          id: 'zoom-fit',
          label: 'Zoom to fit',
          icon: <FitIcon size={14} />,
          shortcut: '⇧1',
          onSelect: () => canvas.zoomToFit(),
        },
      );
    }

    return entries;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextMenu, canWrite, playground.archived, canvas, can, toast, openApps, doc, viewer.id]);

  useEffect(() => {
    if (!client) return;
    let instance: WebRtcMesh | null = null;

    const off = client.on('hello', (hello) => {
      instance ??= new WebRtcMesh(client, hello.iceServers);
      setMesh(instance);
    });

    return () => {
      off();
      instance?.destroy();
      setMesh(null);
    };
  }, [client]);

  // Surface connection problems once, rather than on every retry.
  useEffect(() => {
    if (!client) return;
    return client.on('error', (error) => {
      if (error.fatal) toast.error(error.message);
    });
  }, [client, toast]);

  useEffect(() => {
    if (status === 'evicted') {
      toast.error('A host removed you from this playground.', {
        label: 'Go to dashboard',
        onClick: () => window.location.assign('/dashboard'),
      });
    }
  }, [status, toast]);

  /**
   * Opens a file card's uploaded bytes in a new tab.
   *
   * The renderer draws a labelled card because it cannot draw an arbitrary
   * format; this is the "open the real thing" half of that honest bargain —
   * a signed URL, minted only after access is checked server-side.
   */
  const openFileObject = async (object: FileObject) => {
    const result = await getDownloadUrlAction(object.fileId);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    window.open(result.data.url, '_blank', 'noopener,noreferrer');
  };

  /**
   * The Image and File tools open a picker instead of placing a placeholder:
   * a card with no uploaded file behind it is a fake (§66).
   */
  useEffect(() => {
    if (
      canvas.tool !== 'image' &&
      canvas.tool !== 'video' &&
      canvas.tool !== 'audio' &&
      canvas.tool !== 'file'
    )
      return;
    if (canvas.tool === 'image') imageInputRef.current?.click();
    else if (canvas.tool === 'video') videoInputRef.current?.click();
    else if (canvas.tool === 'audio') audioInputRef.current?.click();
    else fileInputRef.current?.click();
    canvas.setTool('select');
  }, [canvas]);

  const handleImageUpload = async (selected: FileList | null) => {
    const file = selected?.[0];
    if (imageInputRef.current) imageInputRef.current.value = '';
    if (!file || !file.type.startsWith('image/')) {
      if (file) toast.error('Pick an image file.');
      return;
    }

    try {
      const outcome = await uploadFile(file, playground.id);
      const size = await imageSizeOf(outcome.fileId).catch(() => ({ width: 400, height: 300 }));
      canvas.createImageObject(outcome.fileId, file.name, size.width, size.height);
      toast.success(`${file.name} added to the canvas`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The upload failed.');
    }
  };

  /**
   * Video lands as a poster/player card: the canvas never decodes video
   * bytes, it just shows the frame. A poster is generated client-side and
   * uploaded as a sibling file so panning past a video is cheap for everyone
   * in the room.
   */
  const handleVideoUpload = async (selected: FileList | null) => {
    const file = selected?.[0];
    if (videoInputRef.current) videoInputRef.current.value = '';
    if (!file || !file.type.startsWith('video/')) {
      if (file) toast.error('Pick a video file.');
      return;
    }

    try {
      const meta = await readVideoMetadata(file, playground.id);
      const outcome = await uploadFile(file, playground.id);
      canvas.createVideoObject(
        outcome.fileId,
        file.name,
        file.type || 'video/mp4',
        file.size,
        meta.durationSeconds,
        meta.posterFileId,
      );
      toast.success(`${file.name} added to the canvas`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The upload failed.');
    }
  };

  const handleAudioUpload = async (selected: FileList | null) => {
    const file = selected?.[0];
    if (audioInputRef.current) audioInputRef.current.value = '';
    if (!file || !file.type.startsWith('audio/')) {
      if (file) toast.error('Pick an audio file.');
      return;
    }

    try {
      const outcome = await uploadFile(file, playground.id);
      const durationSeconds = await audioDurationOf(file).catch(() => null);
      canvas.createAudioObject(
        outcome.fileId,
        file.name,
        file.type || 'audio/mpeg',
        file.size,
        durationSeconds,
      );
      toast.success(`${file.name} added to the canvas`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The upload failed.');
    }
  };

  /**
   * Any other file type — a PDF, a dataset, a video, a recording.
   *
   * These land as a card rather than a preview: the renderer cannot draw an
   * arbitrary format, and pretending to would be worse than a labelled card
   * that opens the real file.
   */
  const handleFileUpload = async (selected: FileList | null) => {
    const file = selected?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file) return;

    try {
      const outcome = await uploadFile(file, playground.id);
      canvas.createFileObject(
        outcome.fileId,
        file.name,
        file.type || 'application/octet-stream',
        file.size,
      );
      toast.success(`${file.name} added to the canvas`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The upload failed.');
    }
  };

  /** Reads an uploaded image's natural dimensions for a sensible default size. */
  const imageSizeOf = (fileId: string) =>
    getEmbedUrlAction(fileId).then((result) => {
      if (!result.ok) throw new Error('embed');
      return new Promise<{ width: number; height: number }>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
        image.onerror = () => reject(new Error('load'));
        image.src = result.data.url;
      });
    });

  /** Reads an audio file's duration from a throwaway object URL. */
  const audioDurationOf = (file: File) =>
    new Promise<number | null>((resolve) => {
      const element = document.createElement('audio');
      const url = URL.createObjectURL(file);
      const done = (value: number | null) => {
        URL.revokeObjectURL(url);
        resolve(value);
      };
      element.onloadedmetadata = () =>
        done(Number.isFinite(element.duration) ? element.duration : null);
      element.onerror = () => done(null);
      element.src = url;
    });

  /**
   * Uploads a video plus a poster frame generated in the browser.
   *
   * The poster is optional in the data model: if the browser refuses to seek
   * (an exotic codec), the video still lands and simply renders as a dark
   * player card.
   */
  const readVideoMetadata = async (
    file: File,
    playgroundId: string,
  ): Promise<{ durationSeconds: number | null; posterFileId: string | null }> => {
    const url = URL.createObjectURL(file);
    try {
      const video = document.createElement('video');
      video.muted = true;
      video.preload = 'metadata';
      video.src = url;

      const durationSeconds = await new Promise<number | null>((resolve) => {
        video.onloadedmetadata = () =>
          resolve(Number.isFinite(video.duration) ? video.duration : null);
        video.onerror = () => resolve(null);
        setTimeout(() => resolve(null), 4000);
      });

      // Seek to 0.5s (or 10% in, whichever is shorter) for a representative frame.
      const seekTo = Math.min((video.duration || 0) * 0.1, 0.5);
      await new Promise<void>((resolve) => {
        video.onseeked = () => resolve();
        video.onerror = () => resolve();
        try {
          video.currentTime = Math.max(0.1, seekTo);
        } catch {
          resolve();
        }
        setTimeout(() => resolve(), 4000);
      });

      let posterFileId: string | null = null;
      if (video.videoWidth > 0) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.min(640, video.videoWidth);
        canvas.height = Math.round(canvas.width * (video.videoHeight / video.videoWidth));
        canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((result) => resolve(result), 'image/jpeg', 0.72),
        );
        if (blob) {
          try {
            const outcome = await uploadFile(
              new File([blob], `${file.name}.jpg`, { type: 'image/jpeg' }),
              playgroundId,
            );
            posterFileId = outcome.fileId;
          } catch {
            posterFileId = null;
          }
        }
      }

      return { durationSeconds, posterFileId };
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  // Command palette (§52).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // The playground owns pointer gestures; disable browser overscroll while here.
  useEffect(() => {
    document.body.dataset.surface = 'playground';
    return () => {
      delete document.body.dataset.surface;
    };
  }, []);

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[var(--color-paper)]">
      <CanvasSurface
        canvasRef={canvas.canvasRef}
        containerRef={canvas.containerRef}
        readOnly={!canWrite || playground.archived}
      />

      <TopBar
        playground={playground}
        saveStatus={saveStatus}
        connectionStatus={status}
        onOpenPalette={() => setPaletteOpen(true)}
      >
        <CatchUp
          playgroundId={playground.id}
          viewerId={viewer.id}
          members={members}
          ready={docReady}
          frames={canvas.frames}
          getObjects={canvas.getObjects}
          getViewport={canvas.viewport}
          flyToRect={canvas.flyToRect}
        />
        <FocusTimer />
      </TopBar>

      <SpacesSwitcher frames={canvas.frames} activeId={activeSpace} onSelect={selectSpace} />

      {/* Right cluster: session control beside the faces it concerns. */}
      <div className="overlay top-3 right-3 flex items-center gap-2">
        <div className="flex items-center gap-2 max-[900px]:hidden">
          <SessionControls
            presenter={presenter}
            viewer={viewer}
            members={members}
            can={can}
            client={client}
            isFollowing={canvas.isFollowing}
            onToggleFollow={() => canvas.setFollowing(!canvas.isFollowing)}
          />
        </div>
        <div className="glass flex h-[52px] items-center gap-1 pr-1.5 pl-2.5">
          <div className="max-[760px]:hidden">
            <PresenceBar client={client} members={members} viewerId={viewer.id} can={can} bare />
          </div>
          <span
            className="mx-1 h-5 w-px bg-[var(--color-chrome-border)] max-[760px]:hidden"
            aria-hidden
          />
          <ChatToggleButton
            open={chatOpen}
            onToggle={() => {
              setFilesOpen(false);
              setChatOpen((open) => !open);
            }}
          />
          <Tooltip label="Files">
            <button
              type="button"
              className="tool-button"
              data-active={filesOpen}
              onClick={() => {
                setChatOpen(false);
                setFilesOpen((open) => !open);
              }}
              aria-label="Toggle files"
              aria-pressed={filesOpen}
            >
              <FolderIcon size={17} />
            </button>
          </Tooltip>
        </div>
        <ShareButton />
      </div>

      {contextMenu && contextMenuEntries.length > 0 ? (
        <CanvasContextMenu
          x={contextMenu.screen.x}
          y={contextMenu.screen.y}
          entries={contextMenuEntries}
          onClose={() => setContextMenu(null)}
        />
      ) : null}

      {canWrite && !playground.archived ? (
        <Toolbar
          tool={canvas.tool}
          onToolChange={canvas.setTool}
          onQuickCreate={(kind, template) => void handleCreateApp(kind, template)}
          style={canvas.style}
          onStyleChange={canvas.setStyle}
          can={can}
          selectionCount={canvas.selection.length}
          onDelete={canvas.deleteSelection}
          onDuplicate={canvas.duplicateSelection}
          onBringToFront={canvas.bringToFront}
          onSendToBack={canvas.sendToBack}
          onLock={() => canvas.lockSelection(true)}
          stickyTone={canvas.stickyTone}
          onStickyToneChange={canvas.setStickyTone}
          onAttachLink={() => setLinkDialogOpen(true)}
          onApplyAnimation={(preset, durationMs, delayMs) =>
            canvas.applyAnimation(preset, durationMs, delayMs)
          }
          selectionAnimation={selectionAnimation}
          onAskAi={canAskAi ? askAi : undefined}
          aiSuggestions={aiSuggestions}
        />
      ) : null}

      <ZoomControls
        zoom={canvas.zoom}
        onZoomIn={canvas.zoomIn}
        onZoomOut={canvas.zoomOut}
        onZoomToFit={canvas.zoomToFit}
        onResetZoom={canvas.resetZoom}
      />

      {settings.activityFeedEnabled ? <ActivityFeed events={activity} /> : null}

      {mediaRequest.request ? (
        <MediaRequestPrompt
          request={mediaRequest.request}
          onAccept={mediaRequest.accept}
          onDecline={mediaRequest.decline}
        />
      ) : null}

      {editingObject ? (
        <TextEditorOverlay
          object={editingObject}
          doc={doc}
          userId={viewer.id}
          viewport={canvas.viewport()}
          onClose={() => setEditingObject(null)}
        />
      ) : null}

      {/*
        Bottom-left control cluster: devices, chat and files together.

        These used to be three separate floats centred at the bottom, with the
        chat and files toggles positioned by hardcoded offsets from the centre
        (`left-[calc(50%+130px)]`). That put all of them underneath the
        AI-supervision disclosure, which is also bottom-centred — so the
        disclosure line lay straight across the mic and camera buttons.

        Anchoring the cluster to the left edge solves the collision at its
        cause and removes the magic offsets: the row sizes itself.
      */}
      <div className="overlay bottom-4 left-3 flex items-center gap-2 max-[1180px]:bottom-[100px]">
        {canWrite && !playground.archived ? (
          <HistoryPill
            canUndo={canvas.canUndo}
            canRedo={canvas.canRedo}
            onUndo={canvas.undo}
            onRedo={canvas.redo}
          />
        ) : null}
        <MediaDock
          client={client}
          mesh={mesh}
          can={can}
          viewerId={viewer.id}
          // Chat and files open into the right-hand strip the video column
          // uses, so the column steps aside rather than hiding under them.
          sidePanelOpen={chatOpen || filesOpen}
        />
      </div>

      <ChatPanel
        client={client}
        open={chatOpen}
        onClose={() => setChatOpen(false)}
        canChat={can('chat:send')}
        viewerId={viewer.id}
      />

      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => void handleImageUpload(event.target.files)}
      />

      <input
        ref={videoInputRef}
        type="file"
        accept="video/*"
        hidden
        onChange={(event) => void handleVideoUpload(event.target.files)}
      />

      <input
        ref={audioInputRef}
        type="file"
        accept="audio/*"
        hidden
        onChange={(event) => void handleAudioUpload(event.target.files)}
      />

      {/* No `accept`: the point of this one is that any file type is allowed. */}
      <input
        ref={fileInputRef}
        type="file"
        hidden
        onChange={(event) => void handleFileUpload(event.target.files)}
      />

      <FileManager
        playgroundId={playground.id}
        open={filesOpen}
        onClose={() => setFilesOpen(false)}
        can={can}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        can={can}
        canvas={canvas}
        client={client}
        playgroundId={playground.id}
      />

      {/*
        The standing AI-supervision disclosure. Two switches gate it: the
        feature itself (host-enabled supervision) and this display setting,
        which the owner controls per playground and which is hidden by
        default. Toggling supervision on or off is always announced in the
        activity feed regardless of whether this line is shown.
      */}
      {playground.aiSupervisionEnabled && playground.showSupervisionNotice ? (
        <SupervisionNotice />
      ) : null}

      {openApps.openApps.map((app) =>
        app.type === 'external' ? (
          <ExternalResourceWindow
            key={app.id}
            object={app as ExternalResourceObject}
            onClose={() => openApps.close(app.id)}
            onMetaChanged={(resourceId, patch) =>
              canvasApiRef.current?.updateExternalObject(resourceId, patch)
            }
          />
        ) : (
          <AppWindow
            key={app.id}
            appObject={app}
            playgroundDoc={doc}
            client={client}
            userId={viewer.id}
            userName={viewer.name}
            userColor={viewer.color}
            can={can}
            onClose={() => openApps.close(app.id)}
            onCollapse={() => undefined}
          />
        ),
      )}

      {pendingCreate ? (
        <NewResourceDialog
          kind={pendingCreate}
          connections={connections}
          busy={creating}
          onChooseNative={(remember) => void handleCreateNative(pendingCreate, remember)}
          onChooseProvider={(provider, remember) =>
            void handleCreateInProvider(pendingCreate, provider, remember)
          }
          onAttachLink={() => {
            setPendingCreate(null);
            setLinkDialogOpen(true);
          }}
          onCancel={() => setPendingCreate(null)}
        />
      ) : null}

      {linkDialogOpen ? (
        <AttachLinkDialog
          playgroundId={playground.id}
          onClose={() => setLinkDialogOpen(false)}
          onAttached={(canvasData) => {
            canvasApiRef.current?.createExternalObject(canvasData);
            setLinkDialogOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * Standing disclosure that AI supervision is on (§61).
 *
 * Deliberately always visible rather than a dismissible toast: participants are
 * entitled to know their activity is being analysed for as long as it is.
 *
 * It stays bottom-centred, but is held to the gap between the bottom-left
 * control cluster and the bottom-right zoom controls. Letting it widen freely
 * would put it back on top of the mic and camera buttons on a narrower window —
 * exactly the collision this layout was rearranged to remove.
 */
function SupervisionNotice() {
  const text =
    'AI supervision is on for this playground. Activity events are analysed against the host’s rules.';

  return (
    <div className="overlay bottom-[100px] left-1/2 max-w-[calc(100vw-2rem)] -translate-x-1/2 sm:max-w-[calc(100vw-36rem)]">
      <div className="panel-chrome flex items-center gap-2 px-3 py-1.5 text-[11px] text-[var(--color-chrome-muted)]">
        <span
          className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--color-warning)]"
          aria-hidden
        />
        {/* Truncates rather than overlapping; the full sentence stays available
            on hover and to assistive technology. */}
        <span className="truncate" title={text}>
          {text}
        </span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Ask AI helpers
// ---------------------------------------------------------------------------

/**
 * What the AI sees of the board: the space names, then the text of notes and
 * text objects currently in view. Bounded so a huge board never becomes a
 * huge prompt.
 */
function boardContext(api: ReturnType<typeof useCanvasController>): string {
  const viewport = api.viewport();
  const view = {
    x: viewport.x,
    y: viewport.y,
    width: viewport.width / Math.max(viewport.zoom, 0.01),
    height: viewport.height / Math.max(viewport.zoom, 0.01),
  };

  const lines: string[] = [];
  if (api.frames.length > 0) {
    lines.push(`Spaces on this board: ${api.frames.map((frame) => frame.name).join(', ')}`);
  }

  for (const object of api.getObjects()) {
    if (lines.length >= 60) break;
    if (object.hidden) continue;
    const text = (object as { text?: string }).text ?? (object as { title?: string }).title;
    if (!text || !text.trim()) continue;
    const inView =
      object.x + object.width >= view.x &&
      object.x <= view.x + view.width &&
      object.y + object.height >= view.y &&
      object.y <= view.y + view.height;
    if (!inView) continue;
    lines.push(`- ${text.trim().replace(/\s+/g, ' ').slice(0, 200)}`);
  }

  return lines.join('\n').slice(0, 5800);
}

// ---------------------------------------------------------------------------
// Create-flow helpers
// ---------------------------------------------------------------------------

/**
 * Providers that can host the given kind of document.
 *
 * Only a provider with a *live, working* connection counts. A configured but
 * unconnected Integration is not offered here — it would silently start an
 * OAuth flow in the middle of a "create a spreadsheet" click.
 */
function availableExternalProviders(kind: CreateKind, connections: ConnectionSummary[]): string[] {
  const supported = kind === 'document' || kind === 'spreadsheet' || kind === 'presentation';
  if (!supported) return [];

  return connections
    .filter((connection) => connection.state === 'CONNECTED' || connection.state === 'SYNCING')
    .map((connection) => connection.provider)
    .filter((provider) => provider === 'google' || provider === 'microsoft');
}

/** A sensible default title, using the provider-neutral word for the kind. */
function defaultExternalName(kind: CreateKind): string {
  switch (kind) {
    case 'document':
      return 'Untitled document';
    case 'spreadsheet':
      return 'Untitled spreadsheet';
    case 'presentation':
      return 'Untitled presentation';
  }
}

// ---------------------------------------------------------------------------
// Context-menu helpers
// ---------------------------------------------------------------------------

/** App windows are the four embedded applications. */
function isAppObjectType(type: string): boolean {
  return (
    type === 'document' || type === 'spreadsheet' || type === 'presentation' || type === 'code'
  );
}

/**
 * Whether the object belongs to a group.
 *
 * Drives a single menu row that is either "Group" or "Ungroup": showing both
 * would leave one of them permanently disabled, which reads as a broken menu
 * rather than a state-dependent one.
 */
function hasGroup(object: { groupId?: string | null } | null): boolean {
  return Boolean(object?.groupId);
}
