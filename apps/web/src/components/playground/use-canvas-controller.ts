'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Y from 'yjs';
import {
  DEFAULT_ANIMATION,
  DEFAULT_STYLE,
  createId,
  type CanvasObject,
  type CanvasObjectType,
  type ObjectAnimation,
  type ObjectStyle,
  type Point,
  type PresenceUser,
  type Rect,
} from '@playground/shared';
import { canvasDoc } from '@playground/collab';
import {
  SpatialIndex,
  StrokeBuilder,
  TOOLS,
  TOOL_DEFAULT_SIZE,
  TOOL_STYLE_DEFAULTS,
  animationUntil,
  backingStoreSize,
  buildIndex,
  centerOn,
  constrainAngle,
  createCanvasHistory,
  createViewport,
  easeOutCubic,
  exceedsDragThreshold,
  fitRect,
  gridSpacing,
  handleCursor,
  hitTest,
  hitTestHandles,
  lerpViewport,
  matchRemoteViewport,
  pan,
  rectFromDrag,
  render,
  rotatedBounds,
  screenToWorld,
  selectionHandles,
  snapPoint,
  toolForShortcut,
  zoomByWheel,
  zoomIn as zoomInViewport,
  zoomOut as zoomOutViewport,
  type CanvasHistory,
  type HandlePosition,
  type ToolId,
  type ViewportState,
} from '@playground/canvas';
import type { RealtimeClient } from '@/lib/realtime/client';
import { getEmbedUrlAction } from '@/lib/actions/files';

/**
 * The canvas controller.
 *
 * Owns everything that must not go through React state: the viewport, the
 * pointer interaction machine, the spatial index and the render loop. React
 * only sees the small slice it needs for chrome (active tool, selection size,
 * zoom percentage), which is what keeps a 60 Hz drag from re-rendering the app.
 *
 * All document mutations go through `@playground/collab`, so the same CRDT
 * semantics apply here as on the server.
 */

type Interaction =
  | { kind: 'idle' }
  | { kind: 'panning'; lastScreen: Point }
  | { kind: 'drawing'; builder: StrokeBuilder; style: ObjectStyle }
  | { kind: 'creating'; tool: ToolId; origin: Point; current: Point }
  | { kind: 'moving'; origin: Point; last: Point; ids: string[]; moved: boolean }
  | { kind: 'resizing'; handle: HandlePosition; origin: Point; startBounds: Rect; ids: string[] }
  | { kind: 'rotating'; center: Point; id: string; startAngle: number; startRotation: number }
  | { kind: 'marquee'; origin: Point; current: Point }
  | { kind: 'laser'; points: { x: number; y: number; at: number }[] };

export interface CanvasControllerOptions {
  doc: Y.Doc;
  client: RealtimeClient | null;
  userId: string;
  canWrite: boolean;
  background: 'CREAM_PAPER' | 'PLAIN' | 'GRID' | 'DOTS' | 'RULED';
  snapEnabled: boolean;
  gridEnabled: boolean;
  /** Called when an app window is opened, so the shell can mount its editor. */
  onOpenApp?: (object: CanvasObject) => void;
  /**
   * App placement tools route through here instead of placing a blank
   * object: the shell creates the server-side entity, places the card and
   * opens the editor. A canvas object without an appId opens nothing.
   */
  onCreateApp?: (kind: 'document' | 'spreadsheet' | 'presentation' | 'code') => void;
  /** Called when a text object needs a DOM editor overlaid. */
  onEditText?: (object: CanvasObject | null) => void;
  /**
   * Right-click on the canvas.
   *
   * The controller reports *what* was under the pointer and *where* on screen;
   * it does not render the menu. Building the menu inside the canvas
   * component would mean re-implementing buttons, focus handling and dismissal
   * on a 2D context, which is the same reason the editors are DOM overlays.
   */
  onContextMenu?: (event: CanvasContextMenuEvent) => void;
}

/** What a right-click landed on, and where to put the menu. */
export interface CanvasContextMenuEvent {
  /** The object under the pointer, or null when the canvas itself was hit. */
  object: CanvasObject | null;
  /** Selection at the moment of the right-click, after any select-on-right-click. */
  selection: string[];
  /** Pointer position in viewport coordinates, for positioning the menu. */
  screen: Point;
  /** Same point in world coordinates, for actions that create objects. */
  world: Point;
}

export interface CanvasApi {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  containerRef: React.RefObject<HTMLDivElement | null>;

  tool: ToolId;
  setTool: (tool: ToolId) => void;
  style: ObjectStyle;
  setStyle: (patch: Partial<ObjectStyle>) => void;

  /** Tone the next placed sticky note gets; set from the toolbar colour grid. */
  stickyTone: string;
  setStickyTone: (tone: string) => void;

  selection: string[];
  /** The selected objects themselves — a cheap array filter over the live objects. */
  selectionObjects: CanvasObject[];
  zoom: number;

  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;

  zoomIn: () => void;
  zoomOut: () => void;
  zoomToFit: () => void;
  zoomToSelection: () => void;
  resetZoom: () => void;
  centerOnPoint: (world: Point) => void;

  deleteSelection: () => void;
  duplicateSelection: () => void;
  /** Clipboard verbs. `paste` places at the pointer when one is known. */
  copySelection: () => void;
  cutSelection: () => void;
  paste: () => void;
  canPaste: boolean;
  /** Groups the selection behind one id so it moves as a unit. */
  groupSelection: () => void;
  ungroupSelection: () => void;
  bringToFront: () => void;
  sendToBack: () => void;
  lockSelection: (locked: boolean) => void;
  /** Nudges the selection by whole world units, for the context menu. */
  nudgeSelection: (dx: number, dy: number) => void;
  selectAll: () => void;
  clearSelection: () => void;

  /** Follow the presenter's viewport (§18). */
  setFollowing: (following: boolean) => void;
  isFollowing: boolean;

  createAppObject: (
    kind: 'document' | 'spreadsheet' | 'presentation' | 'code',
    appId: string,
    title: string,
  ) => string;
  createExternalObject: (data: ExternalCardData) => string;
  /** Patches a resource card's cached display fields after a sync. */
  updateExternalObject: (
    resourceId: string,
    patch: Partial<Pick<ExternalCardData, 'name' | 'ownerName' | 'stale'>>,
  ) => void;
  createImageObject: (
    fileId: string,
    name: string,
    naturalWidth: number,
    naturalHeight: number,
  ) => string;
  /** Places a card for an uploaded non-image file. */
  createFileObject: (fileId: string, name: string, mimeType: string, sizeBytes: number) => string;
  /** Places an uploaded video; drawn as a poster/player card, opened in a player overlay. */
  createVideoObject: (
    fileId: string,
    name: string,
    mimeType: string,
    sizeBytes: number,
    durationSeconds: number | null,
    posterFileId: string | null,
  ) => string;
  /** Places an uploaded audio clip as a waveform strip. */
  createAudioObject: (
    fileId: string,
    name: string,
    mimeType: string,
    sizeBytes: number,
    durationSeconds: number | null,
  ) => string;
  /** Applies an entrance animation to every selected object (§ media toolbar). */
  applyAnimation: (
    preset: 'none' | 'fade' | 'rise' | 'grow' | 'pop',
    durationMs: number,
    delayMs: number,
  ) => void;
  /** Places a plain object at a world point — the empty-canvas context menu. */
  createObjectAt: (type: CanvasObjectType, world: Point) => string;
  viewport: () => ViewportState;

  /**
   * Top-level frames, in reading order — the "spaces" of the v2 switcher.
   * Only changes identity when a frame is added, removed, renamed or moved.
   */
  frames: FrameSummary[];
  /** Live, non-deleted objects (a snapshot; cheap, not React state). */
  getObjects: () => CanvasObject[];
  /**
   * Glides the camera to a world rect. Long hops zoom out a little mid-flight
   * so the move reads as travel rather than a jump.
   */
  flyToRect: (rect: Rect, options?: { padding?: number; maxZoom?: number }) => void;
  /**
   * Places an AI draft: one frame holding a grid of sticky notes, in free
   * space near the middle of the view, as a single undo step. Returns the
   * frame id, or null when the viewer cannot write.
   */
  insertDraft: (draft: CanvasDraft) => string | null;
}

/** A top-level frame as the spaces switcher needs it. */
export interface FrameSummary {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What the AI drafting action hands back for the canvas to place. */
export interface CanvasDraft {
  title: string;
  notes: { text: string; tone: string }[];
}

/**
 * The denormalised fields an external-resource card stores.
 *
 * Position is assigned by the controller; everything else comes from the
 * integration service, so the card can be drawn and opened without a lookup.
 */
export interface ExternalCardData {
  resourceId: string;
  provider: string;
  providerName: string;
  resourceType: string;
  name: string;
  externalUrl: string;
  embedUrl?: string | null;
  thumbnailUrl?: string | null;
  ownerName?: string | null;
  accent?: string;
  launchMode?: string;
  externalModifiedAt?: string | null;
  stale?: boolean;
}

const LASER_TRAIL_MS = 900;

export function useCanvasController(options: CanvasControllerOptions): CanvasApi {
  const { doc, client, userId, canWrite } = options;

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // ---- mutable state, deliberately outside React ------------------------
  const viewportRef = useRef<ViewportState>(createViewport());
  const objectsRef = useRef<CanvasObject[]>([]);
  const indexRef = useRef<SpatialIndex>(new SpatialIndex());
  const selectionRef = useRef<Set<string>>(new Set());
  const interactionRef = useRef<Interaction>({ kind: 'idle' });
  const pointerRef = useRef<Point>({ x: 0, y: 0 });
  const dirtyRef = useRef(true);
  const historyRef = useRef<CanvasHistory | null>(null);
  const followingRef = useRef(false);
  const animationRef = useRef<{
    from: ViewportState;
    to: ViewportState;
    start: number;
    /** Milliseconds; plain zoom/fit moves use the short default. */
    duration?: number;
    /** How far (in log-zoom) a long flight pulls back at its midpoint. */
    bump?: number;
  } | null>(null);
  const imagesRef = useRef<Map<string, CanvasImageSource>>(new Map());
  const peersRef = useRef<PresenceUser[]>([]);
  const spaceHeldRef = useRef(false);
  /** When this client mounted the canvas — the t=0 of entrance animations. */
  const animationAnchorRef = useRef<number | null>(null);

  // ---- React-visible state ------------------------------------------------
  // The canvas opens in Hand: panning is the first thing a new participant
  // does, and a mode that drags the world cannot accidentally scribble on it.
  const [tool, setToolState] = useState<ToolId>('hand');
  const [style, setStyleState] = useState<ObjectStyle>({ ...DEFAULT_STYLE });
  /** Tone the next sticky note is placed with, set from the sticky colour grid. */
  const [stickyTone, setStickyToneState] = useState<string>('amber');
  const [selection, setSelection] = useState<string[]>([]);
  const [zoom, setZoom] = useState(1);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [isFollowing, setIsFollowing] = useState(false);
  const [frames, setFrames] = useState<FrameSummary[]>([]);
  const framesKeyRef = useRef('');

  const toolRef = useRef(tool);
  const styleRef = useRef(style);
  const stickyToneRef = useRef(stickyTone);
  toolRef.current = tool;
  styleRef.current = style;
  stickyToneRef.current = stickyTone;

  const markDirty = useCallback(() => {
    dirtyRef.current = true;
  }, []);

  // -------------------------------------------------------------------------
  // Document binding
  // -------------------------------------------------------------------------

  /**
   * Loads signed URLs for image objects into the render map.
   *
   * Called from every object reload; only file ids not already in the map are
   * fetched, so a canvas full of images costs one signed URL each, once per
   * session.
   */
  const loadImages = useCallback(() => {
    for (const object of objectsRef.current) {
      if (object.type !== 'image' || object.deleted) continue;

      const fileId = (object as { fileId?: string }).fileId;
      if (!fileId || imagesRef.current.has(fileId)) continue;

      // Reserve the slot immediately so the next reload does not double-fetch.
      imagesRef.current.set(fileId, emptyImagePlaceholder());

      void getEmbedUrlAction(fileId)
        .then((result) => {
          if (!result.ok) return;
          const image = new Image();
          image.crossOrigin = 'anonymous';
          image.onload = () => {
            imagesRef.current.set(fileId, image);
            markDirty();
          };
          image.src = result.data.url;
        })
        .catch(() => undefined);
    }
  }, [markDirty]);

  const reloadObjects = useCallback(() => {
    objectsRef.current = canvasDoc.readAllObjects(doc);
    indexRef.current = buildIndex(objectsRef.current);
    markDirty();
    loadImages();

    // Frames feed the spaces switcher. Rebuilt on every change but only pushed
    // into React when something the switcher shows actually changed.
    const next = topLevelFrames(objectsRef.current);
    const key = next
      .map((frame) => `${frame.id}|${frame.name}|${frame.x}|${frame.y}|${frame.width}|${frame.height}`)
      .join(';');
    if (key !== framesKeyRef.current) {
      framesKeyRef.current = key;
      setFrames(next);
    }
  }, [doc, markDirty, loadImages]);

  // Web fonts arrive after the first paint; redraw once they do so canvas
  // text is not left in the fallback face until the next edit.
  useEffect(() => {
    if (typeof document === 'undefined' || !document.fonts) return;
    let cancelled = false;
    void document.fonts.ready.then(() => {
      if (!cancelled) markDirty();
    });
    return () => {
      cancelled = true;
    };
  }, [markDirty]);

  useEffect(() => {
    historyRef.current = createCanvasHistory(doc, { captureTimeout: 400 });
    const unsubscribe = historyRef.current.subscribe((state) => {
      setCanUndo(state.canUndo);
      setCanRedo(state.canRedo);
    });

    reloadObjects();

    const objects = canvasDoc.getObjects(doc);
    const onChange = () => reloadObjects();
    objects.observeDeep(onChange);

    return () => {
      objects.unobserveDeep(onChange);
      unsubscribe();
      historyRef.current?.destroy();
      historyRef.current = null;
    };
  }, [doc, reloadObjects]);

  // Track peers for cursor rendering without re-rendering React.
  useEffect(() => {
    if (!client) return;
    return client.on('peers', (peers) => {
      peersRef.current = peers.filter((peer) => peer.connectionId !== client.myConnectionId);
      markDirty();
    });
  }, [client, markDirty]);

  // Follow the presenter's viewport when enabled (§18).
  useEffect(() => {
    if (!client) return;

    const off = client.on('peers', () => {
      if (!followingRef.current) return;

      const presenterId = client.currentPresenter?.userId;
      if (!presenterId) return;

      const presenterPeer = client.currentPeers.find((peer) => peer.userId === presenterId);
      if (!presenterPeer?.viewport) return;

      const target = matchRemoteViewport(viewportRef.current, presenterPeer.viewport);
      animateViewport(target);
    });

    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  // Forced follow is a host decision; obey it (§18).
  useEffect(() => {
    if (!client) return;
    return client.on('presenter', (presenter) => {
      if (
        presenter.followEnforced &&
        presenter.userId &&
        presenter.userId !== client.selfPresence?.userId
      ) {
        followingRef.current = true;
        setIsFollowing(true);
      } else if (!presenter.followEnforced) {
        // Releasing the enforcement does not force-unfollow; the user keeps
        // whatever they chose.
      }
    });
  }, [client]);

  // -------------------------------------------------------------------------
  // Viewport helpers
  // -------------------------------------------------------------------------

  const animateViewport = useCallback(
    (to: ViewportState) => {
      animationRef.current = { from: { ...viewportRef.current }, to, start: performance.now() };
      markDirty();
    },
    [markDirty],
  );

  const publishViewport = useMemo(() => {
    let last = 0;
    return () => {
      const now = Date.now();
      // Viewport changes matter for follow mode but are not worth cursor-rate
      // traffic; 5 Hz is plenty for a smooth follow.
      if (now - last < 200) return;
      last = now;
      const viewport = viewportRef.current;
      client?.updatePresence({
        viewport: {
          x: viewport.x,
          y: viewport.y,
          zoom: viewport.zoom,
          width: viewport.width,
          height: viewport.height,
        },
      });
    };
  }, [client]);

  const setViewport = useCallback(
    (next: ViewportState) => {
      viewportRef.current = next;
      setZoom(next.zoom);
      markDirty();
      publishViewport();
    },
    [markDirty, publishViewport],
  );

  // -------------------------------------------------------------------------
  // Resize observer
  // -------------------------------------------------------------------------

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const applySize = () => {
      const rect = container.getBoundingClientRect();
      const { width, height, ratio } = backingStoreSize(
        rect.width,
        rect.height,
        window.devicePixelRatio,
      );

      canvas.width = width;
      canvas.height = height;
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;

      viewportRef.current = { ...viewportRef.current, width: rect.width, height: rect.height };
      void ratio;
      markDirty();
    };

    applySize();
    const observer = new ResizeObserver(applySize);
    observer.observe(container);
    return () => observer.disconnect();
  }, [markDirty]);

  // -------------------------------------------------------------------------
  // Render loop
  // -------------------------------------------------------------------------

  useEffect(() => {
    let frame = 0;

    const draw = () => {
      frame = requestAnimationFrame(draw);

      // Viewport animation (zoom-to-fit, follow) drives its own frames.
      const animation = animationRef.current;
      if (animation) {
        const elapsed = performance.now() - animation.start;
        const t = Math.min(1, elapsed / (animation.duration ?? 260));
        if (animation.bump) {
          // A flight: ease in and out, and pull back mid-way around the
          // centre of the interpolated view.
          const eased = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
          const base = lerpViewport(animation.from, animation.to, eased);
          const zoom = base.zoom * Math.exp(-animation.bump * Math.sin(Math.PI * eased));
          const centreX = base.x + base.width / (2 * base.zoom);
          const centreY = base.y + base.height / (2 * base.zoom);
          viewportRef.current = {
            ...base,
            zoom,
            x: centreX - base.width / (2 * zoom),
            y: centreY - base.height / (2 * zoom),
          };
        } else {
          viewportRef.current = lerpViewport(animation.from, animation.to, easeOutCubic(t));
        }
        if (t >= 1) {
          animationRef.current = null;
          setZoom(viewportRef.current.zoom);
          publishViewport();
        }
        dirtyRef.current = true;
      }

      // The laser trail fades, so it needs frames while it is alive.
      const interaction = interactionRef.current;
      if (interaction.kind === 'laser') dirtyRef.current = true;

      if (!dirtyRef.current) return;
      dirtyRef.current = false;

      const canvas = canvasRef.current;
      const context = canvas?.getContext('2d', { alpha: false });
      if (!canvas || !context) return;

      const viewport = viewportRef.current;
      const ratio = canvas.width / Math.max(1, viewport.width);

      const draft = buildDraft(interaction, styleRef.current, toolRef.current);

      // Entrance animations (§ media toolbar) replay for whoever is looking,
      // from the moment this client mounted the canvas. While any object is
      // mid-animation — or looping — the loop keeps itself dirty.
      const now = performance.now();
      if (animationAnchorRef.current === null) animationAnchorRef.current = now;
      let animating = false;
      for (const object of objectsRef.current) {
        const until = animationUntil(
          (object as { animation?: ObjectAnimation | null }).animation ?? DEFAULT_ANIMATION,
          now,
        );
        if (until > now) animating = true;
      }
      if (animating) dirtyRef.current = true;

      render(context, {
        viewport,
        objects: objectsRef.current,
        background: options.background,
        pixelRatio: ratio,
        selection: selectionRef.current,
        remoteSelections: peersRef.current
          .filter((peer) => peer.selection.length > 0)
          .map((peer) => ({ userId: peer.userId, color: peer.color, objectIds: peer.selection })),
        images: imagesRef.current,
        draftStroke: draft.stroke,
        draftShape: draft.shape,
        marquee: draft.marquee,
        showGrid: options.gridEnabled,
        now,
        openedAt: animationAnchorRef.current,
      });

      // Cursors and the laser trail are screen-space chrome, drawn after the
      // world transform is reset so they stay a constant size at any zoom.
      drawPeerCursors(context, viewport, ratio, peersRef.current);
      if (interaction.kind === 'laser') drawLaser(context, viewport, ratio, interaction.points);
    };

    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [options.background, options.gridEnabled, publishViewport]);

  // -------------------------------------------------------------------------
  // Mutations
  // -------------------------------------------------------------------------

  const withHistory = useCallback(
    (fn: () => void) => {
      const history = historyRef.current;
      if (history) history.transact(doc, fn);
      else fn();
    },
    [doc],
  );

  const applySnap = useCallback(
    (point: Point): Point => {
      if (!options.snapEnabled) return point;
      return snapPoint(point, gridSpacing(viewportRef.current.zoom));
    },
    [options.snapEnabled],
  );

  const commitSelection = useCallback(
    (ids: string[]) => {
      selectionRef.current = new Set(ids);
      setSelection(ids);
      markDirty();
      client?.updatePresenceNow({ selection: ids });
    },
    [client, markDirty],
  );

  const createObjectAt = useCallback(
    (toolId: ToolId, rect: Rect): string | null => {
      const definition = TOOLS[toolId];
      if (!definition.creates || !canWrite) return null;

      const id = createId('object');
      const objectStyle = {
        ...styleRef.current,
        ...(TOOL_STYLE_DEFAULTS[toolId] ?? {}),
      } as ObjectStyle;

      const data: Record<string, unknown> = {};
      if (definition.creates === 'frame') {
        const frameCount = objectsRef.current.filter((object) => object.type === 'frame').length;
        data.name = `Frame ${frameCount + 1}`;
        data.clipContent = true;
      }
      if (definition.creates === 'sticky') {
        data.text = '';
        // The tone is whatever the user last picked in the sticky colour grid,
        // so a run of stickies in one colour is a single pick, not twelve.
        data.tone = stickyToneRef.current;
      }
      if (definition.creates === 'text') {
        data.text = '';
        data.autoHeight = true;
      }
      if (definition.creates === 'table') {
        data.rows = 3;
        data.columns = 3;
        data.cells = Array.from({ length: 9 }, () => '');
        data.headerRow = true;
      }
      if (definition.creates === 'line' || definition.creates === 'arrow') {
        data.points = [
          { x: 0, y: 0 },
          { x: rect.width, y: rect.height },
        ];
      }
      if (definition.creates === 'polygon') data.sides = 6;
      if (definition.creates === 'star') {
        data.sides = 5;
        data.innerRatio = 0.45;
      }

      withHistory(() => {
        canvasDoc.createObject(
          doc,
          {
            id,
            type: definition.creates!,
            x: rect.x,
            y: rect.y,
            width: Math.max(1, rect.width),
            height: Math.max(1, rect.height),
            userId,
            style: objectStyle,
            data,
          },
          'local',
        );
      });

      return id;
    },
    [canWrite, doc, userId, withHistory],
  );

  // -------------------------------------------------------------------------
  // Pointer interaction
  // -------------------------------------------------------------------------

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const toWorld = (event: PointerEvent): Point => {
      const rect = canvas.getBoundingClientRect();
      return screenToWorld(viewportRef.current, {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
    };

    const toScreen = (event: PointerEvent): Point => {
      const rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };

    /**
     * Right-click.
     *
     * Figma's behaviour is the reference here, and one part of it matters more
     * than the rest: right-clicking an object that is *not* selected selects
     * it first, while right-clicking one that *is* selected keeps the whole
     * selection — so acting on five nodes at once never requires the user to
     * give up the selection to open the menu.
     */
    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();

      const rect = canvas.getBoundingClientRect();
      const screen = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      const world = screenToWorld(viewportRef.current, screen);
      pointerRef.current = world;

      const hit = hitTest(visibleObjects(), world, viewportRef.current.zoom);

      if (hit && !selectionRef.current.has(hit.id)) {
        commitSelection([hit.id]);
      } else if (!hit && selectionRef.current.size > 0) {
        // Right-clicking empty canvas drops the selection, which is what makes
        // "Paste here" unambiguous.
        commitSelection([]);
      }

      options.onContextMenu?.({
        object: hit,
        selection: [...selectionRef.current],
        screen,
        world,
      });
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.button === 1 || (event.button === 0 && spaceHeldRef.current)) {
        // Middle-drag and space-drag always pan, whatever tool is active.
        interactionRef.current = { kind: 'panning', lastScreen: toScreen(event) };
        canvas.setPointerCapture(event.pointerId);
        return;
      }
      if (event.button !== 0) return;

      canvas.setPointerCapture(event.pointerId);
      const world = toWorld(event);
      pointerRef.current = world;

      const activeTool = toolRef.current;
      const definition = TOOLS[activeTool];

      if (definition.kind === 'pan') {
        interactionRef.current = { kind: 'panning', lastScreen: toScreen(event) };
        return;
      }

      if (definition.kind === 'laser') {
        interactionRef.current = { kind: 'laser', points: [{ ...world, at: Date.now() }] };
        return;
      }

      if (definition.kind === 'draw' && canWrite) {
        const builder = new StrokeBuilder();
        builder.add(world, event.pressure || 0.5);
        interactionRef.current = {
          kind: 'drawing',
          builder,
          style: { ...styleRef.current, ...(TOOL_STYLE_DEFAULTS[activeTool] ?? {}) } as ObjectStyle,
        };
        return;
      }

      if (definition.kind === 'erase' && canWrite) {
        const target = hitTest(visibleObjects(), world, viewportRef.current.zoom);
        if (target) withHistory(() => canvasDoc.deleteObject(doc, target.id, userId, 'local'));
        return;
      }

      if ((definition.kind === 'shape' || definition.kind === 'linear') && canWrite) {
        const snapped = applySnap(world);
        interactionRef.current = {
          kind: 'creating',
          tool: activeTool,
          origin: snapped,
          current: snapped,
        };
        return;
      }

      if (definition.kind === 'place' && canWrite) {
        // App tools never place directly — a blank object with no appId is a
        // dead window. The shell creates the real app and opens the editor.
        if (isAppObjectTool(activeTool)) {
          if (definition.oneShot) setToolState('select');
          options.onCreateApp?.(activeTool);
          return;
        }

        const size = TOOL_DEFAULT_SIZE[activeTool] ?? { width: 200, height: 160 };
        const snapped = applySnap(world);
        const id = createObjectAt(activeTool, {
          x: snapped.x,
          y: snapped.y,
          width: size.width,
          height: size.height,
        });
        if (id) {
          commitSelection([id]);
          if (definition.oneShot) setToolState('select');
          if (definition.creates === 'text' || definition.creates === 'sticky') {
            const created = canvasDoc.readObjectById(doc, id);
            if (created) options.onEditText?.(created);
          }
        }
        return;
      }

      // --- select tool ---------------------------------------------------
      if (definition.kind === 'select' || definition.kind === 'text') {
        const selected = objectsRef.current.filter((object) => selectionRef.current.has(object.id));

        // Handles take priority over objects underneath them.
        if (selected.length > 0) {
          const box = selectionBounds(selected);
          if (box) {
            const rotation = selected.length === 1 ? selected[0]!.rotation : 0;
            const handle = hitTestHandles(
              selectionHandles(box, rotation, viewportRef.current.zoom),
              world,
              viewportRef.current.zoom,
            );

            if (handle === 'rotate' && selected.length === 1 && canWrite) {
              const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
              interactionRef.current = {
                kind: 'rotating',
                center,
                id: selected[0]!.id,
                startAngle: Math.atan2(world.y - center.y, world.x - center.x),
                startRotation: selected[0]!.rotation,
              };
              return;
            }

            if (handle && canWrite) {
              interactionRef.current = {
                kind: 'resizing',
                handle,
                origin: world,
                startBounds: box,
                ids: selected.map((object) => object.id),
              };
              return;
            }
          }
        }

        const target = hitTest(visibleObjects(), world, viewportRef.current.zoom);

        if (!target) {
          if (!event.shiftKey) commitSelection([]);
          interactionRef.current = { kind: 'marquee', origin: world, current: world };
          return;
        }

        const alreadySelected = selectionRef.current.has(target.id);

        if (event.shiftKey) {
          const next = new Set(selectionRef.current);
          if (alreadySelected) next.delete(target.id);
          else next.add(target.id);
          commitSelection([...next]);
        } else if (!alreadySelected) {
          commitSelection([target.id]);
        }

        if (canWrite && !target.locked) {
          const ids = event.shiftKey || alreadySelected ? [...selectionRef.current] : [target.id];
          interactionRef.current = {
            kind: 'moving',
            origin: world,
            last: world,
            ids,
            moved: false,
          };
        }
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      const world = toWorld(event);
      pointerRef.current = world;

      // Publish the cursor at the throttled presence rate (§11).
      client?.updatePresence({
        cursor: { x: world.x, y: world.y, tool: toolRef.current, pressed: event.buttons > 0 },
      });

      const interaction = interactionRef.current;

      switch (interaction.kind) {
        case 'panning': {
          const screen = toScreen(event);
          setViewport(
            pan(
              viewportRef.current,
              screen.x - interaction.lastScreen.x,
              screen.y - interaction.lastScreen.y,
            ),
          );
          interaction.lastScreen = screen;
          break;
        }

        case 'drawing':
          if (interaction.builder.add(world, event.pressure || 0.5)) markDirty();
          break;

        case 'creating':
          interaction.current = event.shiftKey
            ? constrainAngle(interaction.origin, world)
            : applySnap(world);
          markDirty();
          break;

        case 'moving': {
          const dx = world.x - interaction.last.x;
          const dy = world.y - interaction.last.y;
          if (dx === 0 && dy === 0) break;

          if (
            !interaction.moved &&
            !exceedsDragThreshold(interaction.origin, world, viewportRef.current.zoom)
          ) {
            break;
          }
          interaction.moved = true;

          withHistory(() =>
            canvasDoc.translateObjects(doc, interaction.ids, dx, dy, userId, 'local'),
          );
          interaction.last = world;
          break;
        }

        case 'resizing': {
          const { startBounds, handle } = interaction;
          const next = resizeBounds(startBounds, handle, world, event.shiftKey);

          const scaleX = startBounds.width === 0 ? 1 : next.width / startBounds.width;
          const scaleY = startBounds.height === 0 ? 1 : next.height / startBounds.height;
          const anchor = anchorFor(startBounds, handle);

          withHistory(() =>
            canvasDoc.scaleObjects(doc, interaction.ids, anchor, scaleX, scaleY, userId, 'local'),
          );
          interaction.startBounds = next;
          break;
        }

        case 'rotating': {
          const angle = Math.atan2(world.y - interaction.center.y, world.x - interaction.center.x);
          let rotation = interaction.startRotation + (angle - interaction.startAngle);
          // Shift snaps to 15°, matching the line-angle constraint.
          if (event.shiftKey) rotation = Math.round(rotation / (Math.PI / 12)) * (Math.PI / 12);
          withHistory(() =>
            canvasDoc.updateObject(doc, interaction.id, { rotation }, userId, 'local'),
          );
          break;
        }

        case 'marquee':
          interaction.current = world;
          markDirty();
          break;

        case 'laser': {
          const now = Date.now();
          interaction.points.push({ ...world, at: now });
          // Keep only the visible tail so the array cannot grow unbounded.
          interaction.points = interaction.points.filter(
            (point) => now - point.at < LASER_TRAIL_MS,
          );
          markDirty();
          break;
        }

        case 'idle': {
          // Hover cursor feedback over selection handles.
          const selected = objectsRef.current.filter((object) =>
            selectionRef.current.has(object.id),
          );
          if (selected.length > 0 && canWrite) {
            const box = selectionBounds(selected);
            if (box) {
              const rotation = selected.length === 1 ? selected[0]!.rotation : 0;
              const handle = hitTestHandles(
                selectionHandles(box, rotation, viewportRef.current.zoom),
                world,
                viewportRef.current.zoom,
              );
              canvas.style.cursor = handle
                ? handleCursor(handle, rotation)
                : TOOLS[toolRef.current].cursor;
              break;
            }
          }
          canvas.style.cursor = spaceHeldRef.current ? 'grab' : TOOLS[toolRef.current].cursor;
          break;
        }
      }
    };

    const onPointerUp = (event: PointerEvent) => {
      const interaction = interactionRef.current;
      const world = toWorld(event);

      switch (interaction.kind) {
        case 'drawing': {
          const finished = interaction.builder.finish();
          if (finished && finished.points.length > 1) {
            const id = createId('object');
            const toolId = toolRef.current;
            withHistory(() =>
              canvasDoc.createObject(
                doc,
                {
                  id,
                  type: TOOLS[toolId].creates ?? 'pen',
                  x: finished.bounds.x,
                  y: finished.bounds.y,
                  width: finished.bounds.width,
                  height: finished.bounds.height,
                  userId,
                  style: interaction.style,
                  data: { points: finished.points, simplified: finished.simplified },
                },
                'local',
              ),
            );
          }
          break;
        }

        case 'creating': {
          const rect = rectFromDrag(interaction.origin, interaction.current, {
            constrain: event.shiftKey,
            fromCenter: event.altKey,
          });

          const definition = TOOLS[interaction.tool];
          const isLinear = definition.kind === 'linear';

          // A click without a drag places a default-sized shape rather than a
          // zero-size one the user then has to resize.
          const tooSmall = rect.width < 4 && rect.height < 4;
          const finalRect = tooSmall
            ? (() => {
                const size = TOOL_DEFAULT_SIZE[interaction.tool] ?? { width: 160, height: 120 };
                return { x: rect.x, y: rect.y, width: size.width, height: size.height };
              })()
            : rect;

          const id = createObjectAt(interaction.tool, finalRect);

          if (id && isLinear) {
            // Linear objects store their points relative to x/y.
            const end = tooSmall
              ? { x: finalRect.width, y: 0 }
              : { x: interaction.current.x - finalRect.x, y: interaction.current.y - finalRect.y };
            const start = tooSmall
              ? { x: 0, y: 0 }
              : { x: interaction.origin.x - finalRect.x, y: interaction.origin.y - finalRect.y };
            withHistory(() =>
              canvasDoc.updateObject(doc, id, { points: [start, end] }, userId, 'local'),
            );
          }

          if (id) commitSelection([id]);
          if (TOOLS[interaction.tool].oneShot) setToolState('select');
          break;
        }

        case 'marquee': {
          const rect = rectFromDrag(interaction.origin, interaction.current);
          const ids = indexRef.current.queryContained(rect).filter((id) => {
            const object = objectsRef.current.find((candidate) => candidate.id === id);
            return object && !object.locked && !object.hidden;
          });
          commitSelection(event.shiftKey ? [...new Set([...selectionRef.current, ...ids])] : ids);
          break;
        }

        case 'moving':
          // A click that never moved on an app window or a resource card opens it.
          if (!interaction.moved && interaction.ids.length === 1) {
            const object = objectsRef.current.find(
              (candidate) => candidate.id === interaction.ids[0],
            );
            if (object && isOpenableObject(object)) options.onOpenApp?.(object);
          }
          break;

        case 'laser':
          // The trail fades on its own; nothing is committed to the document.
          break;
      }

      if (interaction.kind !== 'laser') interactionRef.current = { kind: 'idle' };
      historyRef.current?.breakGroup();
      canvas.releasePointerCapture(event.pointerId);
      void world;
      markDirty();
    };

    const onDoubleClick = (event: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const world = screenToWorld(viewportRef.current, {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });

      const target = hitTest(visibleObjects(), world, viewportRef.current.zoom);
      if (!target) return;

      if (isOpenableObject(target)) {
        options.onOpenApp?.(target);
        return;
      }
      if (canWrite && (target.type === 'text' || target.type === 'sticky')) {
        options.onEditText?.(target);
      }
    };

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const anchor = { x: event.clientX - rect.left, y: event.clientY - rect.top };

      // Ctrl/Cmd + wheel is zoom (and is what a trackpad pinch produces);
      // a plain wheel pans, which is what a spatial canvas should do.
      if (event.ctrlKey || event.metaKey) {
        setViewport(zoomByWheel(viewportRef.current, anchor, event.deltaY));
      } else {
        setViewport(pan(viewportRef.current, -event.deltaX, -event.deltaY));
      }
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('dblclick', onDoubleClick);
    canvas.addEventListener('contextmenu', onContextMenu);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('dblclick', onDoubleClick);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, [
    applySnap,
    canWrite,
    client,
    commitSelection,
    createObjectAt,
    doc,
    markDirty,
    options,
    setViewport,
    userId,
    withHistory,
  ]);

  // -------------------------------------------------------------------------
  // Keyboard
  // -------------------------------------------------------------------------

  const deleteSelection = useCallback(() => {
    if (!canWrite || selectionRef.current.size === 0) return;
    const ids = [...selectionRef.current];
    withHistory(() => {
      for (const id of ids) canvasDoc.deleteObject(doc, id, userId, 'local');
    });
    commitSelection([]);
  }, [canWrite, commitSelection, doc, userId, withHistory]);

  const duplicateSelection = useCallback(() => {
    if (!canWrite || selectionRef.current.size === 0) return;

    const sources = objectsRef.current.filter((object) => selectionRef.current.has(object.id));
    const newIds: string[] = [];

    withHistory(() => {
      for (const source of sources) {
        const id = createId('object');
        newIds.push(id);

        const { id: _ignored, createdAt, updatedAt, createdBy, updatedBy, z, ...rest } = source;
        void _ignored;
        void createdAt;
        void updatedAt;
        void createdBy;
        void updatedBy;
        void z;

        canvasDoc.createObject(
          doc,
          {
            id,
            type: source.type,
            // Offset so the copy is visibly distinct from the original.
            x: source.x + 24,
            y: source.y + 24,
            width: source.width,
            height: source.height,
            rotation: source.rotation,
            userId,
            style: source.style,
            data: stripBase(rest),
          },
          'local',
        );
      }
    });

    commitSelection(newIds);
  }, [canWrite, commitSelection, doc, userId, withHistory]);

  /**
   * The session clipboard.
   *
   * A ref, not React state: it holds potentially thousands of shape points and
   * nothing renders it, so re-rendering the canvas on every copy would be pure
   * waste. It lives for the session rather than the system clipboard, because
   * writing a faithful representation of canvas objects to the OS clipboard
   * would mean inventing a format nothing else can read.
   */
  const clipboardRef = useRef<CanvasObject[]>([]);
  const [clipboardCount, setClipboardCount] = useState(0);

  const copySelection = useCallback(() => {
    if (selectionRef.current.size === 0) return;
    clipboardRef.current = objectsRef.current.filter((object) =>
      selectionRef.current.has(object.id),
    );
    setClipboardCount(clipboardRef.current.length);
  }, []);

  const cutSelection = useCallback(() => {
    if (!canWrite || selectionRef.current.size === 0) return;
    clipboardRef.current = objectsRef.current.filter((object) =>
      selectionRef.current.has(object.id),
    );
    setClipboardCount(clipboardRef.current.length);
    deleteSelection();
  }, [canWrite, deleteSelection]);

  /**
   * Pastes the clipboard at the pointer when it is over the canvas, and offset
   * from the originals otherwise.
   *
   * Anchoring to the pointer is what makes paste feel like a direct
   * manipulation rather than a copy appearing somewhere arbitrary; the offset
   * is the fallback for a keyboard paste where the pointer may be nowhere near.
   */
  const paste = useCallback(() => {
    if (!canWrite || clipboardRef.current.length === 0) return;

    const sources = clipboardRef.current;
    const newIds: string[] = [];

    // Where the pointer last was, in world space.
    const anchor = screenToWorld(viewportRef.current, pointerRef.current);
    const bounds = selectionBounds(sources);

    withHistory(() => {
      for (const source of sources) {
        const id = createId('object');
        newIds.push(id);

        const { id: _ignored, createdAt, updatedAt, createdBy, updatedBy, z, ...rest } = source;
        void _ignored;
        void createdAt;
        void updatedAt;
        void createdBy;
        void updatedBy;
        void z;

        // Pointer-anchored when the source batch has a sane origin, so the
        // cursor lands on the same relative spot inside the pasted group.
        const offsetX = bounds ? anchor.x - bounds.x : 24;
        const offsetY = bounds ? anchor.y - bounds.y : 24;

        canvasDoc.createObject(
          doc,
          {
            id,
            type: source.type,
            x: source.x + offsetX,
            y: source.y + offsetY,
            width: source.width,
            height: source.height,
            rotation: source.rotation,
            userId,
            style: source.style,
            data: stripBase(rest),
          },
          'local',
        );
      }
    });

    commitSelection(newIds);
  }, [canWrite, commitSelection, doc, userId, withHistory]);

  /**
   * Groups the selection.
   *
   * Grouping writes a shared `groupId` rather than nesting objects, which
   * keeps the CRDT flat: two people grouping and moving different things never
   * fight over a container entry, and ungrouping is a field write rather than
   * a re-parenting operation that could lose children.
   */
  const groupSelection = useCallback(() => {
    if (!canWrite || selectionRef.current.size < 2) return;
    const groupId = createId('object');

    withHistory(() => {
      for (const id of selectionRef.current) {
        canvasDoc.updateObject(doc, id, { groupId } as never, 'local');
      }
    });
  }, [canWrite, doc, withHistory]);

  const ungroupSelection = useCallback(() => {
    if (!canWrite || selectionRef.current.size === 0) return;

    withHistory(() => {
      for (const id of selectionRef.current) {
        canvasDoc.updateObject(doc, id, { groupId: null } as never, 'local');
      }
    });
  }, [canWrite, doc, withHistory]);

  const nudgeSelection = useCallback(
    (dx: number, dy: number) => {
      if (!canWrite || selectionRef.current.size === 0) return;
      withHistory(() =>
        canvasDoc.translateObjects(doc, [...selectionRef.current], dx, dy, 'local'),
      );
    },
    [canWrite, doc, withHistory],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      // Never steal keys from a text field or an embedded editor.
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          target.closest('[data-editor]'))
      ) {
        return;
      }

      const meta = event.metaKey || event.ctrlKey;

      if (event.code === 'Space' && !event.repeat) {
        spaceHeldRef.current = true;
        return;
      }

      if (meta && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) historyRef.current?.redo();
        else historyRef.current?.undo();
        return;
      }

      if (meta && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        commitSelection(
          visibleObjects()
            .filter((object) => !object.locked)
            .map((object) => object.id),
        );
        return;
      }

      if (meta && event.key.toLowerCase() === 'd') {
        event.preventDefault();
        duplicateSelection();
        return;
      }

      if (meta && event.key.toLowerCase() === 'c') {
        event.preventDefault();
        copySelection();
        return;
      }

      if (meta && event.key.toLowerCase() === 'x') {
        event.preventDefault();
        cutSelection();
        return;
      }

      if (meta && event.key.toLowerCase() === 'v') {
        event.preventDefault();
        paste();
        return;
      }

      if (meta && event.key.toLowerCase() === 'g') {
        event.preventDefault();
        if (event.shiftKey) ungroupSelection();
        else groupSelection();
        return;
      }

      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        deleteSelection();
        return;
      }

      if (event.key === 'Escape') {
        commitSelection([]);
        setToolState('select');
        return;
      }

      // Arrow-key nudge: 1 world unit, or 10 with shift.
      if (event.key.startsWith('Arrow') && selectionRef.current.size > 0 && canWrite) {
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
        withHistory(() =>
          canvasDoc.translateObjects(doc, [...selectionRef.current], dx, dy, userId, 'local'),
        );
        return;
      }

      if (!meta) {
        const next = toolForShortcut(event.key, event.shiftKey);
        if (next) {
          event.preventDefault();
          setToolState(next);
        }
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') spaceHeldRef.current = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    canWrite,
    commitSelection,
    deleteSelection,
    doc,
    duplicateSelection,
    copySelection,
    cutSelection,
    paste,
    groupSelection,
    ungroupSelection,
    userId,
    withHistory,
  ]);

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  const visibleObjects = useCallback(
    () => objectsRef.current.filter((object) => !object.deleted && !object.hidden),
    [],
  );

  const zoomToFit = useCallback(() => {
    const objects = visibleObjects();
    if (objects.length === 0) return;
    const bounds = selectionBounds(objects);
    if (bounds) animateViewport(fitRect(viewportRef.current, bounds, { padding: 80 }));
  }, [animateViewport, visibleObjects]);

  const zoomToSelection = useCallback(() => {
    const selected = objectsRef.current.filter((object) => selectionRef.current.has(object.id));
    if (selected.length === 0) {
      zoomToFit();
      return;
    }
    const bounds = selectionBounds(selected);
    if (bounds) animateViewport(fitRect(viewportRef.current, bounds, { padding: 120, maxZoom: 2 }));
  }, [animateViewport, zoomToFit]);

  return {
    canvasRef,
    containerRef,

    tool,
    setTool: setToolState,
    style,
    setStyle: (patch) => setStyleState((current) => ({ ...current, ...patch })),

    stickyTone,
    setStickyTone: (tone) => {
      stickyToneRef.current = tone;
      setStickyToneState(tone);
    },

    selection,
    /** Snapshot of the selected objects, for chrome that reads their data. */
    selectionObjects: objectsRef.current.filter((object) => selection.includes(object.id)),
    zoom,

    canUndo,
    canRedo,
    undo: () => historyRef.current?.undo(),
    redo: () => historyRef.current?.redo(),

    zoomIn: () => animateViewport(zoomInViewport(viewportRef.current)),
    zoomOut: () => animateViewport(zoomOutViewport(viewportRef.current)),
    zoomToFit,
    zoomToSelection,
    resetZoom: () => animateViewport({ ...viewportRef.current, zoom: 1 }),
    centerOnPoint: (world) => animateViewport(centerOn(viewportRef.current, world)),

    deleteSelection,
    duplicateSelection,
    copySelection,
    cutSelection,
    paste,
    canPaste: clipboardCount > 0,
    groupSelection,
    ungroupSelection,
    nudgeSelection,
    bringToFront: () => {
      if (!canWrite) return;
      withHistory(() => {
        for (const id of selectionRef.current) canvasDoc.bringToFront(doc, id, userId, 'local');
      });
    },
    sendToBack: () => {
      if (!canWrite) return;
      withHistory(() => {
        for (const id of selectionRef.current) canvasDoc.sendToBack(doc, id, userId, 'local');
      });
    },
    lockSelection: (locked) => {
      if (!canWrite) return;
      withHistory(() => {
        for (const id of selectionRef.current) {
          canvasDoc.updateObject(doc, id, { locked }, userId, 'local');
        }
      });
    },
    selectAll: () =>
      commitSelection(
        visibleObjects()
          .filter((object) => !object.locked)
          .map((object) => object.id),
      ),
    clearSelection: () => commitSelection([]),

    setFollowing: (following) => {
      followingRef.current = following;
      setIsFollowing(following);
      client?.followSelf(following);
    },
    isFollowing,

    createAppObject: (kind, appId, title) => {
      const id = createId('object');
      const size = TOOL_DEFAULT_SIZE[kind] ?? { width: 560, height: 400 };
      const center = screenToWorld(viewportRef.current, {
        x: viewportRef.current.width / 2,
        y: viewportRef.current.height / 2,
      });

      withHistory(() =>
        canvasDoc.createObject(
          doc,
          {
            id,
            type: kind,
            x: center.x - size.width / 2,
            y: center.y - size.height / 2,
            width: size.width,
            height: size.height,
            userId,
            style: {
              ...DEFAULT_STYLE,
              fill: '#ffffff',
              fillStyle: 'solid',
              radius: 10,
              shadow: true,
            },
            data: { appId, title, collapsed: false },
          },
          'local',
        ),
      );

      commitSelection([id]);

      // Creating an app opens it: the user asked for a document, not for a
      // rectangle they then have to double-click.
      const created = canvasDoc.readObjectById(doc, id);
      if (created) options.onOpenApp?.(created);

      return id;
    },

    /**
     * Places a third-party resource card at viewport centre.
     *
     * The card is deliberately placed *without* opening anything: a resource
     * backed by a real Google or Microsoft document opens in a new tab, so
     * auto-opening would yank the user out of the Playground. The placement is
     * the acknowledgement; the Open affordance is the action.
     */
    createExternalObject: (data) => {
      const id = createId('object');
      const size = TOOL_DEFAULT_SIZE.spreadsheet ?? { width: 300, height: 132 };

      const center = screenToWorld(viewportRef.current, {
        x: viewportRef.current.width / 2,
        y: viewportRef.current.height / 2,
      });

      withHistory(() =>
        canvasDoc.createObject(
          doc,
          {
            id,
            type: 'external',
            x: center.x - size.width / 2,
            y: center.y - size.height / 2,
            width: size.width,
            height: size.height,
            userId,
            style: {
              ...DEFAULT_STYLE,
              fill: '#ffffff',
              fillStyle: 'solid',
              radius: 10,
              shadow: true,
            },
            data: { ...data },
          },
          'local',
        ),
      );

      commitSelection([id]);
      return id;
    },

    /**
     * Places a plain object at a specific world point.
     *
     * Exists for the empty-canvas context menu, where "Add sticky note" has to
     * land where the user right-clicked rather than at the middle of the
     * viewport — the pointer is the whole reason they opened the menu there.
     */
    createObjectAt: (type, world) => {
      const id = createId('object');
      const size = TOOL_DEFAULT_SIZE[type as keyof typeof TOOL_DEFAULT_SIZE] ?? {
        width: 200,
        height: 140,
      };

      withHistory(() =>
        canvasDoc.createObject(
          doc,
          {
            id,
            type,
            x: world.x - size.width / 2,
            y: world.y - size.height / 2,
            width: size.width,
            height: size.height,
            userId,
            style: {
              ...DEFAULT_STYLE,
              ...((TOOL_STYLE_DEFAULTS[type as keyof typeof TOOL_STYLE_DEFAULTS] ?? {}) as object),
            },
            data: {},
          },
          'local',
        ),
      );

      commitSelection([id]);
      return id;
    },

    /**
     * Pushes refreshed provider metadata onto the card.
     *
     * Applied through the CRDT rather than local state: a title that changed
     * because someone renamed the file upstream should reach every participant's
     * canvas, not just the one who pressed Refresh.
     */
    updateExternalObject: (resourceId, patch) => {
      const object = objectsRef.current.find(
        (candidate) =>
          candidate.type === 'external' &&
          (candidate as { resourceId?: string }).resourceId === resourceId,
      );
      if (!object) return;

      withHistory(() => canvasDoc.updateObject(doc, object.id, patch as never, 'local'));
      dirtyRef.current = true;
    },
    createImageObject: (fileId, name, naturalWidth, naturalHeight) => {
      const id = createId('object');

      const maxDimension = 420;
      const scale = Math.min(1, maxDimension / Math.max(naturalWidth, naturalHeight, 1));
      const width = Math.max(40, naturalWidth * scale);
      const height = Math.max(40, naturalHeight * scale);

      const center = screenToWorld(viewportRef.current, {
        x: viewportRef.current.width / 2,
        y: viewportRef.current.height / 2,
      });

      withHistory(() =>
        canvasDoc.createObject(
          doc,
          {
            id,
            type: 'image',
            x: center.x - width / 2,
            y: center.y - height / 2,
            width,
            height,
            userId,
            style: { ...DEFAULT_STYLE },
            data: { fileId, naturalWidth, naturalHeight, altText: name },
          },
          'local',
        ),
      );

      commitSelection([id]);
      return id;
    },

    /**
     * Places a card for an uploaded file that is not an image.
     *
     * The card carries the metadata rather than a preview: the renderer draws a
     * labelled card, and clicking it downloads the real file through a signed
     * URL. That is the honest representation — the bytes live in object
     * storage, not on the canvas.
     */
    createFileObject: (fileId, name, mimeType, sizeBytes) => {
      const id = createId('object');
      const size = TOOL_DEFAULT_SIZE.file ?? { width: 280, height: 96 };

      const center = screenToWorld(viewportRef.current, {
        x: viewportRef.current.width / 2,
        y: viewportRef.current.height / 2,
      });

      withHistory(() =>
        canvasDoc.createObject(
          doc,
          {
            id,
            type: 'file',
            x: center.x - size.width / 2,
            y: center.y - size.height / 2,
            width: size.width,
            height: size.height,
            userId,
            style: {
              ...DEFAULT_STYLE,
              fill: '#ffffff',
              fillStyle: 'solid',
              radius: 10,
              shadow: true,
            },
            data: { fileId, name, mimeType, sizeBytes },
          },
          'local',
        ),
      );

      commitSelection([id]);
      return id;
    },

    /**
     * Places an uploaded video.
     *
     * The canvas draws the poster frame (or a dark player card); the bytes are
     * only loaded when the user opens the player, so panning past a video
     * never starts a decode.
     */
    createVideoObject: (fileId, name, mimeType, sizeBytes, durationSeconds, posterFileId) => {
      const id = createId('object');
      const size = TOOL_DEFAULT_SIZE.video ?? { width: 480, height: 270 };

      const center = screenToWorld(viewportRef.current, {
        x: viewportRef.current.width / 2,
        y: viewportRef.current.height / 2,
      });

      withHistory(() =>
        canvasDoc.createObject(
          doc,
          {
            id,
            type: 'video',
            x: center.x - size.width / 2,
            y: center.y - size.height / 2,
            width: size.width,
            height: size.height,
            userId,
            style: {
              ...DEFAULT_STYLE,
              fill: '#2b2724',
              fillStyle: 'solid',
              radius: 8,
              shadow: true,
            },
            data: { fileId, name, mimeType, sizeBytes, durationSeconds, posterFileId },
          },
          'local',
        ),
      );

      commitSelection([id]);
      return id;
    },

    /** Places an uploaded audio clip as a compact waveform strip. */
    createAudioObject: (fileId, name, mimeType, sizeBytes, durationSeconds) => {
      const id = createId('object');
      const size = TOOL_DEFAULT_SIZE.audio ?? { width: 320, height: 72 };

      const center = screenToWorld(viewportRef.current, {
        x: viewportRef.current.width / 2,
        y: viewportRef.current.height / 2,
      });

      withHistory(() =>
        canvasDoc.createObject(
          doc,
          {
            id,
            type: 'audio',
            x: center.x - size.width / 2,
            y: center.y - size.height / 2,
            width: size.width,
            height: size.height,
            userId,
            style: {
              ...DEFAULT_STYLE,
              fill: '#ffffff',
              fillStyle: 'solid',
              radius: 10,
              shadow: true,
            },
            data: { fileId, name, mimeType, sizeBytes, durationSeconds },
          },
          'local',
        ),
      );

      commitSelection([id]);
      return id;
    },

    /**
     * Applies an entrance animation to the selection.
     *
     * One CRDT write per object carrying the whole animation descriptor — the
     * preset, duration and delay are data on the object, and every client
     * replays them from its own clock. Nothing animates on the wire.
     */
    applyAnimation: (preset, durationMs, delayMs) => {
      for (const id of selectionRef.current) {
        const object = objectsRef.current.find((candidate) => candidate.id === id);
        if (!object || object.locked) continue;
        withHistory(() =>
          canvasDoc.updateObject(
            doc,
            id,
            { animation: { preset, durationMs, delayMs, loopEveryMs: null } } as never,
            userId,
            'local',
          ),
        );
      }
    },

    viewport: () => viewportRef.current,

    frames,
    getObjects: () => objectsRef.current.filter((object) => !object.deleted),

    flyToRect: (rect, options) => {
      const from = viewportRef.current;
      const to = fitRect(from, rect, {
        padding: options?.padding ?? 96,
        maxZoom: options?.maxZoom ?? 1.15,
      });

      if (prefersReducedMotion()) {
        setViewport(to);
        return;
      }

      // Distance between the two view centres, measured in "screens" at the
      // wider of the two zooms: the further the hop, the more it pulls back.
      const fromCentre = {
        x: from.x + from.width / (2 * from.zoom),
        y: from.y + from.height / (2 * from.zoom),
      };
      const toCentre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      const screens =
        Math.hypot(toCentre.x - fromCentre.x, toCentre.y - fromCentre.y) /
        (Math.max(1, from.width) / Math.min(from.zoom, to.zoom));
      const bump = screens > 0.6 ? Math.min(1.1, Math.log(1 + screens) * 0.55) : 0;

      animationRef.current = {
        from: { ...from },
        to,
        start: performance.now(),
        duration: bump > 0 ? 620 + 420 * Math.min(1, bump) : 420,
        bump,
      };
      markDirty();
    },

    insertDraft: (draft) => {
      if (!canWrite || draft.notes.length === 0) return null;

      const noteSize = TOOL_DEFAULT_SIZE.sticky ?? { width: 220, height: 180 };
      const columns = Math.min(3, draft.notes.length);
      const rows = Math.ceil(draft.notes.length / columns);
      const gap = 24;
      const pad = 40;
      const width = pad * 2 + columns * noteSize.width + (columns - 1) * gap;
      const height = pad * 2 + rows * noteSize.height + (rows - 1) * gap;

      const centre = screenToWorld(viewportRef.current, {
        x: viewportRef.current.width / 2,
        y: viewportRef.current.height / 2,
      });
      const spot = findFreeSpot(objectsRef.current, centre, width, height);
      const frameId = createId('object');

      withHistory(() => {
        canvasDoc.createObject(
          doc,
          {
            id: frameId,
            type: 'frame',
            x: spot.x,
            y: spot.y,
            width,
            height,
            userId,
            style: { ...DEFAULT_STYLE, ...((TOOL_STYLE_DEFAULTS.frame ?? {}) as object) },
            data: { name: draft.title.slice(0, 80) || 'AI draft', clipContent: true },
          },
          'local',
        );

        draft.notes.forEach((note, index) => {
          const column = index % columns;
          const row = Math.floor(index / columns);
          canvasDoc.createObject(
            doc,
            {
              id: createId('object'),
              type: 'sticky',
              x: spot.x + pad + column * (noteSize.width + gap),
              y: spot.y + pad + row * (noteSize.height + gap),
              width: noteSize.width,
              height: noteSize.height,
              userId,
              frameId,
              style: { ...DEFAULT_STYLE, ...((TOOL_STYLE_DEFAULTS.sticky ?? {}) as object) },
              data: { text: note.text.slice(0, 400), tone: note.tone },
            },
            'local',
          );
        });
      });

      commitSelection([frameId]);
      return frameId;
    },
  };
}

/** Top-level, visible frames ordered by slide index, then left-to-right. */
function topLevelFrames(objects: readonly CanvasObject[]): FrameSummary[] {
  return objects
    .filter(
      (object) => object.type === 'frame' && !object.deleted && !object.hidden && !object.frameId,
    )
    .map((object) => {
      const frame = object as CanvasObject & { name?: string; slideIndex?: number | null };
      return {
        id: frame.id,
        name: frame.name?.trim() || 'Untitled frame',
        x: frame.x,
        y: frame.y,
        width: frame.width,
        height: frame.height,
        order: typeof frame.slideIndex === 'number' ? frame.slideIndex : Number.POSITIVE_INFINITY,
      };
    })
    .sort((a, b) => a.order - b.order || a.x - b.x || a.y - b.y)
    .map(({ order: _order, ...frame }) => frame);
}

/**
 * Finds room for a new block near a point: tries the point itself, then rings
 * of candidates around it, and returns the first spot that clears every
 * visible object by a margin. Falls back to the point when nothing is free.
 */
function findFreeSpot(
  objects: readonly CanvasObject[],
  centre: Point,
  width: number,
  height: number,
): Point {
  const margin = 48;
  const solid = objects.filter((object) => !object.deleted && !object.hidden);
  const collides = (x: number, y: number) =>
    solid.some(
      (object) =>
        x < object.x + object.width + margin &&
        x + width + margin > object.x &&
        y < object.y + object.height + margin &&
        y + height + margin > object.y,
    );

  const step = Math.max(width, height) * 0.6;
  for (let ring = 0; ring < 10; ring += 1) {
    const count = ring === 0 ? 1 : ring * 8;
    for (let index = 0; index < count; index += 1) {
      const angle = (index / count) * Math.PI * 2;
      const x = Math.round(centre.x - width / 2 + Math.cos(angle) * ring * step);
      const y = Math.round(centre.y - height / 2 + Math.sin(angle) * ring * step);
      if (!collides(x, y)) return { x, y };
    }
  }
  return { x: Math.round(centre.x - width / 2), y: Math.round(centre.y - height / 2) };
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Placeholder so the renderer's fallback shows while a signed URL loads.
 *
 * Created lazily: this module also loads during SSR, where `document` does
 * not exist, and a module-level createElement would crash the server render.
 */
let emptyImage: CanvasImageSource | null = null;
function emptyImagePlaceholder(): CanvasImageSource {
  emptyImage ??= document.createElement('canvas');
  return emptyImage;
}

function isAppObjectTool(
  tool: ToolId,
): tool is 'document' | 'spreadsheet' | 'presentation' | 'code' {
  return (
    tool === 'document' || tool === 'spreadsheet' || tool === 'presentation' || tool === 'code'
  );
}

function isAppObject(object: CanvasObject): boolean {
  return (
    object.type === 'document' ||
    object.type === 'spreadsheet' ||
    object.type === 'presentation' ||
    object.type === 'code'
  );
}

/**
 * True for objects that open something when activated.
 *
 * External resource cards join app windows here, and so do file cards: all
 * three are "open me" objects rather than content drawn on the canvas. A file
 * card that did nothing when clicked would be a dead object on the canvas.
 */
function isOpenableObject(object: CanvasObject): boolean {
  return isAppObject(object) || object.type === 'external' || object.type === 'file';
}

/** Removes base fields so a duplicate's type-specific data survives cleanly. */
function stripBase(rest: Record<string, unknown>): Record<string, unknown> {
  const out = { ...rest };
  for (const key of [
    'x',
    'y',
    'width',
    'height',
    'rotation',
    'style',
    'type',
    'deleted',
    'deletedAt',
    'deletedBy',
  ]) {
    delete out[key];
  }
  return out;
}

function selectionBounds(objects: readonly CanvasObject[]): Rect | null {
  if (objects.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const object of objects) {
    const bounds = rotatedBounds(object);
    minX = Math.min(minX, bounds.x);
    minY = Math.min(minY, bounds.y);
    maxX = Math.max(maxX, bounds.x + bounds.width);
    maxY = Math.max(maxY, bounds.y + bounds.height);
  }

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Opposite corner/edge, which stays fixed while a handle is dragged. */
function anchorFor(bounds: Rect, handle: HandlePosition): Point {
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;

  switch (handle) {
    case 'nw':
      return { x: right, y: bottom };
    case 'n':
      return { x: centerX, y: bottom };
    case 'ne':
      return { x: bounds.x, y: bottom };
    case 'e':
      return { x: bounds.x, y: centerY };
    case 'se':
      return { x: bounds.x, y: bounds.y };
    case 's':
      return { x: centerX, y: bounds.y };
    case 'sw':
      return { x: right, y: bounds.y };
    case 'w':
      return { x: right, y: centerY };
    default:
      return { x: centerX, y: centerY };
  }
}

function resizeBounds(
  bounds: Rect,
  handle: HandlePosition,
  pointer: Point,
  constrain: boolean,
): Rect {
  let { x, y, width, height } = bounds;
  const right = x + width;
  const bottom = y + height;

  if (handle.includes('w')) {
    x = Math.min(pointer.x, right - 1);
    width = right - x;
  }
  if (handle.includes('e')) width = Math.max(1, pointer.x - x);
  if (handle.includes('n')) {
    y = Math.min(pointer.y, bottom - 1);
    height = bottom - y;
  }
  if (handle.includes('s')) height = Math.max(1, pointer.y - y);

  if (constrain && bounds.width > 0 && bounds.height > 0) {
    const ratio = bounds.width / bounds.height;
    if (width / height > ratio) width = height * ratio;
    else height = width / ratio;
  }

  return { x, y, width, height };
}

function buildDraft(
  interaction: Interaction,
  style: ObjectStyle,
  tool: ToolId,
): {
  stroke: { points: readonly { x: number; y: number; p: number }[]; style: ObjectStyle } | null;
  shape: { type: string; rect: Rect; style: ObjectStyle } | null;
  marquee: Rect | null;
} {
  if (interaction.kind === 'drawing') {
    return {
      stroke: { points: interaction.builder.current(), style: interaction.style },
      shape: null,
      marquee: null,
    };
  }

  if (interaction.kind === 'creating') {
    const definition = TOOLS[interaction.tool];
    return {
      stroke: null,
      shape: {
        type: definition.creates ?? 'rectangle',
        rect: rectFromDrag(interaction.origin, interaction.current),
        style: { ...style, ...(TOOL_STYLE_DEFAULTS[interaction.tool] ?? {}) } as ObjectStyle,
      },
      marquee: null,
    };
  }

  if (interaction.kind === 'marquee') {
    return {
      stroke: null,
      shape: null,
      marquee: rectFromDrag(interaction.origin, interaction.current),
    };
  }

  void tool;
  return { stroke: null, shape: null, marquee: null };
}

/**
 * Peer cursors, drawn in screen space.
 *
 * Kept out of the world transform so a cursor stays the same size at 0.1× and
 * at 8× zoom — a cursor that scales with the canvas is unusable at either end.
 */
function drawPeerCursors(
  context: CanvasRenderingContext2D,
  viewport: ViewportState,
  ratio: number,
  peers: readonly PresenceUser[],
): void {
  context.setTransform(ratio, 0, 0, ratio, 0, 0);

  for (const peer of peers) {
    if (!peer.cursor) continue;

    const x = (peer.cursor.x - viewport.x) * viewport.zoom;
    const y = (peer.cursor.y - viewport.y) * viewport.zoom;

    // Skip cursors outside the viewport rather than clipping them at the edge.
    if (x < -40 || y < -40 || x > viewport.width + 40 || y > viewport.height + 40) continue;

    context.save();
    context.translate(x, y);

    // Pointer.
    context.beginPath();
    context.moveTo(0, 0);
    context.lineTo(0, 15);
    context.lineTo(4, 11.5);
    context.lineTo(7, 17.5);
    context.lineTo(9.5, 16.5);
    context.lineTo(6.5, 10.5);
    context.lineTo(11.5, 10.5);
    context.closePath();

    context.fillStyle = peer.color;
    context.strokeStyle = '#ffffff';
    context.lineWidth = 1.2;
    context.fill();
    context.stroke();

    // Name label.
    context.font = '500 11px Figtree, system-ui, sans-serif';
    const label = peer.name;
    const width = context.measureText(label).width;

    context.beginPath();
    context.roundRect(13, 11, width + 12, 18, 4);
    context.fillStyle = peer.color;
    context.fill();

    context.fillStyle = '#ffffff';
    context.textBaseline = 'middle';
    context.fillText(label, 19, 20.5);

    context.restore();
  }
}

/** Fading laser trail — ephemeral, never written to the document. */
function drawLaser(
  context: CanvasRenderingContext2D,
  viewport: ViewportState,
  ratio: number,
  points: readonly { x: number; y: number; at: number }[],
): void {
  if (points.length < 2) return;

  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  const now = Date.now();

  context.save();
  context.lineCap = 'round';
  context.lineJoin = 'round';

  for (let i = 1; i < points.length; i += 1) {
    const point = points[i]!;
    const previous = points[i - 1]!;
    const age = now - point.at;
    if (age > LASER_TRAIL_MS) continue;

    const alpha = 1 - age / LASER_TRAIL_MS;
    context.strokeStyle = `rgba(224, 86, 74, ${alpha.toFixed(3)})`;
    context.lineWidth = 3 + alpha * 3;

    context.beginPath();
    context.moveTo(
      (previous.x - viewport.x) * viewport.zoom,
      (previous.y - viewport.y) * viewport.zoom,
    );
    context.lineTo((point.x - viewport.x) * viewport.zoom, (point.y - viewport.y) * viewport.zoom);
    context.stroke();
  }

  context.restore();
}
