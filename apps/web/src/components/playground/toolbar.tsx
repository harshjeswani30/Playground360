'use client';

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Capability, ObjectStyle } from '@playground/shared';
import { INK_PALETTE, STICKY_TONES, TOOLS, FILL_PALETTE, type ToolId } from '@playground/canvas';
import { Tooltip } from '@/components/ui/primitives';
import {
  AnimationIcon,
  ArrowIcon,
  BlockArrowIcon,
  CircleIcon,
  CloseIcon,
  CodeIcon,
  CommentIcon,
  CursorIcon,
  DiamondIcon,
  DocumentIcon,
  ElbowArrowIcon,
  EraserIcon,
  FileIcon,
  FilmIcon,
  FrameIcon,
  HandIcon,
  HighlighterIcon,
  ImageIcon,
  LaserIcon,
  LineIcon,
  LinkIcon,
  LockIcon,
  MusicIcon,
  PenIcon,
  PencilIcon,
  PlusIcon,
  SheetIcon,
  SlidesIcon,
  SquareIcon,
  StarIcon,
  StickyIcon,
  TableIcon,
  TemplateIcon,
  TextIcon,
  TrashIcon,
  TriangleIcon,
  cx,
  type IconProps,
} from '@/components/ui/icons';
import { TemplatesMarketplace } from './templates-marketplace';

/**
 * The tool palette (§9), rebuilt around *sections* that open subsections —
 * the Miro pattern.
 *
 * The first column holds eight top-level sections; clicking one either acts
 * immediately (AI, select/hand, text) or opens a flyout of the tools inside
 * it. The second and third columns — media and apps — are unchanged.
 */

const TOOL_ICONS: Partial<Record<ToolId, (props: IconProps) => React.ReactElement>> = {
  select: CursorIcon,
  hand: HandIcon,
  text: TextIcon,
  pen: PenIcon,
  pencil: PencilIcon,
  highlighter: HighlighterIcon,
  eraser: EraserIcon,
  laser: LaserIcon,
  line: LineIcon,
  arrow: ArrowIcon,
  rectangle: SquareIcon,
  ellipse: CircleIcon,
  polygon: TriangleIcon,
  star: StarIcon,
  frame: FrameIcon,
  sticky: StickyIcon,
  comment: CommentIcon,
  table: TableIcon,
  image: ImageIcon,
  video: FilmIcon,
  audio: MusicIcon,
  file: FileIcon,
  document: DocumentIcon,
  spreadsheet: SheetIcon,
  presentation: SlidesIcon,
  code: CodeIcon,
};

/** Icon for a tool id, falling back to the square. */
function iconFor(id: ToolId) {
  return TOOL_ICONS[id] ?? SquareIcon;
}

/** A sticky colour as the grid renders it, straight from the canvas theme. */
const STICKY_SWATCHES = Object.entries(STICKY_TONES).map(([tone, value]) => ({
  tone,
  fill: value.fill,
  border: value.border,
}));

/** Two extra neutral squares, matching the reference grid's white/black pair. */
const STICKY_NEUTRALS = [
  { tone: 'white', fill: '#f7f5f0', border: '#d9d4c9' },
  { tone: 'ink', fill: '#2b2724', border: '#1a1713' },
];

export type QuickCreateKind = 'document' | 'spreadsheet' | 'presentation' | 'code';

export interface ToolbarProps {
  tool: ToolId;
  onToolChange: (tool: ToolId) => void;
  style: ObjectStyle;
  onStyleChange: (patch: Partial<ObjectStyle>) => void;
  can: (capability: Capability) => boolean;
  selectionCount: number;
  onDelete: () => void;
  onDuplicate: () => void;
  onBringToFront: () => void;
  onSendToBack: () => void;
  onLock: () => void;
  /** Tone applied to the next sticky note, from the sticky colour grid. */
  stickyTone: string;
  onStickyToneChange: (tone: string) => void;
  /**
   * App buttons (document/spreadsheet/presentation/code) create their entity
   * and open the editor immediately — they are not placement tools.
   */
  onQuickCreate?: (kind: QuickCreateKind, template?: string) => void;
  /** Opens the attach-a-link dialog, used by the Integrations button. */
  onAttachLink?: () => void;
  /** Applies an entrance animation to every selected object. */
  onApplyAnimation?: (
    preset: 'none' | 'fade' | 'rise' | 'grow' | 'pop',
    durationMs: number,
    delayMs: number,
  ) => void;
  selectionAnimation?: {
    preset: 'none' | 'fade' | 'rise' | 'grow' | 'pop';
    durationMs: number;
    delayMs: number;
  } | null;
  /**
   * Ask AI. Resolves true when the draft landed on the canvas, so the dock can
   * fold its prompt back into the tools. Omitted when AI drafting is off.
   */
  onAskAi?: (prompt: string) => Promise<boolean>;
  /** Suggestion chips shown above the prompt, tuned to the current space. */
  aiSuggestions?: string[];
}

const QUICK_CREATE_TOOLS = new Set<ToolId>(['document', 'spreadsheet', 'presentation', 'code']);
const UPLOAD_TOOLS = new Set<ToolId>(['image', 'video', 'audio', 'file']);

/** The section wrapper this flyout is anchored to, supplied by SectionButton. */
const FlyoutAnchorContext = createContext<React.RefObject<HTMLDivElement | null> | null>(null);

/**
 * One flyout anchored to a section button; closes on outside click / Escape.
 *
 * Rendered through a portal and positioned fixed against its anchor: the
 * section columns scroll (`overflow-y: auto`), so an absolutely-positioned
 * flyout inside them is clipped to the column and never reaches the canvas.
 */
function FlyoutMenu({
  open,
  onClose,
  width = 'w-52',
  children,
}: {
  open: boolean;
  onClose: () => void;
  width?: string;
  children: React.ReactNode;
}) {
  const anchorRef = useContext(FlyoutAnchorContext);
  const ref = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => setMounted(true), []);

  // Measure after mount and clamp into the viewport — runs before paint on
  // every commit while open, so the menu never flashes at (0, 0).
  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const anchor = anchorRef?.current;
    const menu = ref.current;
    if (!anchor || !menu) return;

    const rect = anchor.getBoundingClientRect();
    const margin = 8;
    const menuWidth = menu.offsetWidth;
    const menuHeight = menu.offsetHeight;

    // Dock flyouts open upward, centred on their button; if there is no room
    // above (a very short window) they drop below instead.
    const left = Math.max(
      margin,
      Math.min(rect.left + rect.width / 2 - menuWidth / 2, window.innerWidth - menuWidth - margin),
    );
    let top = rect.top - menuHeight - 20;
    if (top < margin) top = Math.min(rect.bottom + 12, window.innerHeight - menuHeight - margin);

    setPos((current) =>
      current && current.top === top && current.left === left ? current : { top, left },
    );
  });

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      // Toggles handle themselves — the follow-up click must see the menu
      // open, or a second click on the section button re-opens instead of
      // closing.
      if (ref.current?.contains(target)) return;
      if (target instanceof Element && target.closest('[data-section-toggle]')) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };

    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open || !mounted) return null;

  return createPortal(
    <div
      ref={ref}
      style={{
        top: pos?.top ?? 0,
        left: pos?.left ?? 0,
        visibility: pos ? 'visible' : 'hidden',
      }}
      className={`panel-chrome animate-in fixed z-[60] max-h-[min(32rem,calc(100dvh-7rem))] overflow-y-auto p-2 chrome-scroll ${width}`}
    >
      {children}
    </div>,
    document.body,
  );
}

/** A row inside a flyout: icon, label, optional shortcut — menu-item styling. */
function FlyoutRow({
  icon,
  label,
  shortcut,
  active,
  onClick,
  swatch,
}: {
  icon?: React.ReactNode;
  label: string;
  shortcut?: string;
  active?: boolean;
  onClick: () => void;
  swatch?: string;
}) {
  return (
    <button
      type="button"
      className={cx('menu-item', active && 'bg-[var(--color-chrome-hover)]')}
      onClick={onClick}
    >
      {swatch ? (
        <span
          className="h-4 w-4 shrink-0 rounded-[4px] border"
          style={{ backgroundColor: swatch, borderColor: 'var(--color-chrome-border)' }}
          aria-hidden
        />
      ) : (
        <span className="shrink-0 opacity-80">{icon}</span>
      )}
      <span className="flex-1 truncate">{label}</span>
      {shortcut ? (
        <span className="text-[11px] text-[var(--color-chrome-muted)]">{shortcut}</span>
      ) : null}
      {active ? (
        <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-accent)]" aria-hidden />
      ) : null}
    </button>
  );
}

/** Thin section rule inside a flyout. */
function FlyoutRule() {
  return <div className="menu-separator" role="separator" />;
}

export function Toolbar({
  tool,
  onToolChange,
  style,
  onStyleChange,
  can,
  selectionCount,
  onDelete,
  onLock,
  stickyTone,
  onStickyToneChange,
  onQuickCreate,
  onAttachLink,
  onApplyAnimation,
  selectionAnimation,
  onAskAi,
  aiSuggestions,
}: ToolbarProps) {
  const [openSection, setOpenSection] = useState<string | null>(null);
  const [marketplaceOpen, setMarketplaceOpen] = useState(false);
  const [mode, setMode] = useState<'tools' | 'ai'>('tools');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [dockWidth, setDockWidth] = useState<number | null>(null);

  const faceRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const closeFlyout = () => setOpenSection(null);
  const toggleSection = (id: string) => setOpenSection((current) => (current === id ? null : id));

  const visible = (id: ToolId): boolean => {
    const capability = TOOLS[id].capability;
    return !capability || can(capability as Capability);
  };

  /** Which dock button the active tool belongs to; drives the sliding indicator. */
  const activeKey =
    tool === 'select'
      ? 'select'
      : tool === 'hand'
        ? 'hand'
        : tool === 'text'
          ? 'text'
          : tool === 'sticky'
            ? 'sticky'
            : tool === 'pen' ||
                tool === 'pencil' ||
                tool === 'highlighter' ||
                tool === 'eraser' ||
                tool === 'laser'
              ? 'draw'
              : tool === 'line' ||
                  tool === 'arrow' ||
                  tool === 'rectangle' ||
                  tool === 'rounded-rectangle' ||
                  tool === 'ellipse' ||
                  tool === 'polygon' ||
                  tool === 'star' ||
                  tool === 'connector'
                ? 'shapes'
                : tool === 'frame' || tool === 'table'
                  ? 'insert'
                  : null;

  // The highlight follows an open flyout, then returns to the active tool, so
  // exactly one button is ever drawn as "on".
  const litKey = openSection ?? activeKey;

  const pickTool = (id: ToolId) => {
    closeFlyout();
    onToolChange(id);
  };

  // Sections whose subsection hides tools this role cannot use collapse into
  // nothing rather than showing an empty panel.
  const shapesItems = (
    ['line', 'arrow', 'connector', 'rectangle', 'ellipse', 'polygon', 'star'] as ToolId[]
  ).filter(visible);
  const drawItems = (['pen', 'pencil', 'highlighter', 'eraser', 'laser'] as ToolId[]).filter(
    visible,
  );
  const styleEnabled = visible('text') || visible('rectangle');
  const insertTiles = buildInsertTiles({
    visible,
    pickTool,
    onQuickCreate,
    onAttachLink,
    openTemplates: () => {
      closeFlyout();
      setMarketplaceOpen(true);
    },
    closeFlyout,
  });

  // Slide the indicator under the active tool. Measured after every commit:
  // buttons appear and disappear with capabilities and selection.
  useLayoutEffect(() => {
    const indicator = indicatorRef.current;
    if (!indicator) return;
    const target =
      mode === 'tools' && litKey
        ? faceRef.current?.querySelector<HTMLElement>(`[data-dock-key="${litKey}"]`)
        : null;
    if (!target) {
      indicator.style.opacity = '0';
      return;
    }
    indicator.style.opacity = '1';
    indicator.style.width = `${target.offsetWidth}px`;
    indicator.style.transform = `translateX(${target.offsetLeft}px)`;
  });

  // The dock morphs between its tools and the AI prompt by animating to the
  // measured width of whichever face is showing.
  useLayoutEffect(() => {
    const measure = () => {
      const face = faceRef.current;
      if (!face) return;
      setDockWidth(Math.min(face.scrollWidth + 12, window.innerWidth - 34));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [mode, selectionCount, styleEnabled, shapesItems.length, drawItems.length, insertTiles.length]);

  const openAi = () => {
    closeFlyout();
    setMode('ai');
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  // "/" opens Ask AI from anywhere on the canvas, unless the user is typing.
  const openAiRef = useRef(openAi);
  openAiRef.current = openAi;
  useEffect(() => {
    if (!onAskAi) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      openAiRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onAskAi]);

  const closeAi = () => {
    if (busy) return;
    setMode('tools');
  };

  const submitPrompt = async (text: string) => {
    const value = text.trim();
    if (!onAskAi || value.length < 2 || busy) return;
    setBusy(true);
    const landed = await onAskAi(value).catch(() => false);
    setBusy(false);
    if (landed) {
      setPrompt('');
      setMode('tools');
    }
  };

  return (
    <div className="overlay bottom-4 left-1/2 -translate-x-1/2">
      {/* Suggestion chips float above the prompt while it is open. */}
      {mode === 'ai' && aiSuggestions && aiSuggestions.length > 0 ? (
        <div className="animate-in absolute bottom-[calc(100%+12px)] left-1/2 flex w-[min(640px,calc(100vw-24px))] -translate-x-1/2 flex-wrap justify-center gap-2">
          {aiSuggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              className="glass ai-chip hover:bg-white"
              disabled={busy}
              onClick={() => {
                setPrompt(suggestion);
                void submitPrompt(suggestion);
              }}
            >
              <SparkleGlyph size={13} />
              {suggestion}
            </button>
          ))}
        </div>
      ) : null}

      <div className="dock-tray">
        <div
          className="dock"
          role="toolbar"
          aria-label="Tools"
          style={{
            width: dockWidth ?? undefined,
            transition: 'width 520ms var(--ease-glide)',
          }}
        >
          <span ref={indicatorRef} className="dock-ind" aria-hidden />

          {mode === 'tools' ? (
            <div ref={faceRef} className="flex w-max items-center gap-[2px]">
              <DockButton
                dockKey="select"
                label="Select"
                shortcut="V"
                active={litKey === 'select'}
                onClick={() => pickTool('select')}
              >
                <CursorIcon size={20} />
              </DockButton>
              <DockButton
                dockKey="hand"
                label="Hand"
                shortcut="H"
                active={litKey === 'hand'}
                onClick={() => pickTool('hand')}
              >
                <HandIcon size={20} />
              </DockButton>

              <span className="dock-sep" aria-hidden />

              {visible('sticky') ? (
                <DockButton
                  dockKey="sticky"
                  label="Sticky note"
                  shortcut="S"
                  active={litKey === 'sticky'}
                  expanded={openSection === 'sticky'}
                  onClick={() => toggleSection('sticky')}
                  flyout={
                    openSection === 'sticky' ? (
                      <FlyoutMenu open onClose={closeFlyout} width="w-[15.5rem]">
                        <div className="grid grid-cols-4 gap-1.5 p-1">
                          {[...STICKY_SWATCHES, ...STICKY_NEUTRALS].map((swatch) => (
                            <button
                              key={swatch.tone}
                              type="button"
                              className={cx(
                                'h-12 rounded-[12px] transition-transform duration-200',
                                stickyTone === swatch.tone
                                  ? 'scale-[1.04] ring-2 ring-[var(--color-select)] ring-offset-2 ring-offset-white'
                                  : 'hover:scale-[1.04]',
                              )}
                              style={{
                                backgroundColor: swatch.fill,
                                boxShadow: 'inset 0 0 0 1px rgb(17 18 22 / 0.08)',
                              }}
                              aria-label={`Sticky ${swatch.tone}`}
                              aria-pressed={stickyTone === swatch.tone}
                              onClick={() => {
                                onStickyToneChange(swatch.tone);
                                pickTool('sticky');
                              }}
                            />
                          ))}
                        </div>
                        <div className="p-1 pt-1.5">
                          <button
                            type="button"
                            className="btn-ink !h-10 w-full justify-center !rounded-[12px] !text-[13.5px]"
                            onClick={() => pickTool('sticky')}
                          >
                            <StickyIcon size={15} /> Place sticky note
                          </button>
                        </div>
                      </FlyoutMenu>
                    ) : null
                  }
                >
                  <StickyIcon size={20} />
                </DockButton>
              ) : null}

              {visible('text') ? (
                <DockButton
                  dockKey="text"
                  label="Text"
                  shortcut="T"
                  active={litKey === 'text'}
                  onClick={() => pickTool('text')}
                >
                  <TextIcon size={20} />
                </DockButton>
              ) : null}

              {shapesItems.length > 0 ? (
                <DockButton
                  dockKey="shapes"
                  label="Shapes and lines"
                  active={litKey === 'shapes'}
                  expanded={openSection === 'shapes'}
                  onClick={() => toggleSection('shapes')}
                  flyout={
                    openSection === 'shapes' ? (
                      <FlyoutMenu open onClose={closeFlyout} width="w-56">
                        {shapesItems.map((id) => {
                          const Icon = iconFor(id);
                          const shapeIcon =
                            id === 'connector' ? (
                              <ElbowArrowIcon size={16} />
                            ) : id === 'polygon' ? (
                              <DiamondIcon size={16} />
                            ) : (
                              <Icon size={16} />
                            );
                          return (
                            <FlyoutRow
                              key={id}
                              icon={shapeIcon}
                              label={
                                id === 'connector'
                                  ? 'Elbow arrow'
                                  : id === 'polygon'
                                    ? 'Rhombus'
                                    : TOOLS[id].label
                              }
                              shortcut={TOOLS[id].shortcut.toUpperCase()}
                              active={tool === id}
                              onClick={() => pickTool(id)}
                            />
                          );
                        })}
                      </FlyoutMenu>
                    ) : null
                  }
                >
                  <ShapesGlyph />
                </DockButton>
              ) : null}

              {drawItems.length > 0 ? (
                <DockButton
                  dockKey="draw"
                  label="Draw"
                  active={litKey === 'draw'}
                  expanded={openSection === 'draw'}
                  onClick={() => toggleSection('draw')}
                  flyout={
                    openSection === 'draw' ? (
                      <FlyoutMenu open onClose={closeFlyout} width="w-52">
                        {drawItems.map((id) => {
                          const Icon = iconFor(id);
                          return (
                            <FlyoutRow
                              key={id}
                              icon={<Icon size={16} />}
                              label={TOOLS[id].label}
                              shortcut={TOOLS[id].shortcut.toUpperCase()}
                              active={tool === id}
                              onClick={() => pickTool(id)}
                            />
                          );
                        })}
                        <FlyoutRule />
                        {/* Ink chips: the colours the pen tools default to. */}
                        <div className="flex items-center justify-center gap-2 py-1.5">
                          {[style.stroke, ...INK_PALETTE.slice(0, 3)].map((color, index) => (
                            <button
                              key={`${color}-${index}`}
                              type="button"
                              className={cx(
                                'h-8 w-8 rounded-full transition-transform duration-200',
                                style.stroke === color && index === 0
                                  ? 'scale-110 ring-2 ring-[var(--color-select)] ring-offset-2 ring-offset-white'
                                  : 'hover:scale-105',
                              )}
                              style={{
                                backgroundColor: color,
                                boxShadow: 'inset 0 0 0 1px rgb(17 18 22 / 0.12)',
                              }}
                              aria-label={`Ink ${color}`}
                              onClick={() => onStyleChange({ stroke: color })}
                            />
                          ))}
                        </div>
                      </FlyoutMenu>
                    ) : null
                  }
                >
                  <PenIcon size={20} />
                </DockButton>
              ) : null}

              {insertTiles.length > 0 || styleEnabled ? (
                <span className="dock-sep" aria-hidden />
              ) : null}

              {insertTiles.length > 0 ? (
                <DockButton
                  dockKey="insert"
                  label="Insert"
                  active={litKey === 'insert'}
                  expanded={openSection === 'insert'}
                  onClick={() => toggleSection('insert')}
                  flyout={
                    openSection === 'insert' ? (
                      <FlyoutMenu open onClose={closeFlyout} width="w-[19rem]">
                        <p className="px-2 pt-1 pb-2 text-[12.5px] font-semibold text-[var(--color-chrome-muted)]">
                          Add to the canvas
                        </p>
                        <div className="grid grid-cols-3 gap-1">
                          {insertTiles.map((tile) => (
                            <button
                              key={tile.id}
                              type="button"
                              className="flex flex-col items-center gap-1.5 rounded-[14px] px-1.5 py-2.5 text-[12.5px] font-medium text-[var(--color-chrome-text)] transition-colors duration-200 hover:bg-[var(--color-chrome-hover)]"
                              onClick={tile.onSelect}
                            >
                              <span
                                className="grid h-10 w-10 place-items-center rounded-[12px]"
                                style={{
                                  backgroundColor: `color-mix(in srgb, ${tile.color} 13%, white)`,
                                  color: tile.color,
                                }}
                              >
                                {tile.icon}
                              </span>
                              <span className="w-full truncate text-center">{tile.label}</span>
                            </button>
                          ))}
                        </div>
                      </FlyoutMenu>
                    ) : null
                  }
                >
                  <PlusIcon size={20} />
                </DockButton>
              ) : null}

              {styleEnabled ? (
                <DockButton
                  dockKey="format"
                  label="Format"
                  active={litKey === 'format'}
                  expanded={openSection === 'format'}
                  onClick={() => toggleSection('format')}
                  flyout={
                    openSection === 'format' ? (
                      <FlyoutMenu open onClose={closeFlyout} width="w-60">
                        <StylePanel style={style} onChange={onStyleChange} />
                        <FlyoutRule />
                        <AnimateSection
                          disabled={selectionCount === 0}
                          selectionAnimation={selectionAnimation ?? null}
                          onApply={(preset, durationMs, delayMs) => {
                            onApplyAnimation?.(preset, durationMs, delayMs);
                            closeFlyout();
                          }}
                        />
                      </FlyoutMenu>
                    ) : null
                  }
                >
                  <FormatGlyph />
                </DockButton>
              ) : null}

              {/* Selection actions appear only while something is selected. */}
              {selectionCount > 0 ? (
                <>
                  <span className="dock-sep" aria-hidden />
                  <DockButton dockKey="lock" label="Lock" onClick={onLock}>
                    <LockIcon size={18} />
                  </DockButton>
                  <DockButton dockKey="delete" label="Delete" shortcut="Del" onClick={onDelete}>
                    <TrashIcon size={18} />
                  </DockButton>
                </>
              ) : null}

              {onAskAi ? (
                <>
                  <span className="dock-sep" aria-hidden />
                  <Tooltip label="Ask AI to draft on the canvas" shortcut="/" side="top">
                    <button type="button" className="dock-ai" onClick={openAi} data-dock-ai>
                      <span className="orb" aria-hidden />
                      Ask AI
                    </button>
                  </Tooltip>
                </>
              ) : null}
            </div>
          ) : (
            <div ref={faceRef} className="flex w-[min(620px,calc(100vw-58px))] items-center gap-2">
              <form
                className="flex min-w-0 flex-1 items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submitPrompt(prompt);
                }}
              >
                <span className="orb ml-1.5" data-busy={busy} aria-hidden />
                <label htmlFor="dock-ai-prompt" className="sr-only">
                  Ask AI
                </label>
                <input
                  id="dock-ai-prompt"
                  ref={inputRef}
                  value={prompt}
                  disabled={busy}
                  maxLength={500}
                  autoComplete="off"
                  onChange={(event) => setPrompt(event.target.value)}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      closeAi();
                    }
                  }}
                  placeholder="Ask AI to draft, plan or brainstorm here"
                  className="h-[46px] min-w-0 flex-1 bg-transparent text-[15px] font-medium text-[var(--color-chrome-text)] outline-none placeholder:text-[var(--color-chrome-muted)]"
                />
                <button
                  type="submit"
                  className="btn-ink !h-10 !rounded-[13px] !px-4 !text-[13.5px] disabled:opacity-60"
                  disabled={busy || prompt.trim().length < 2}
                >
                  {busy ? 'Drafting…' : 'Generate'}
                </button>
              </form>
              <Tooltip label="Close" shortcut="Esc" side="top">
                <button
                  type="button"
                  className="tool-button"
                  onClick={closeAi}
                  aria-label="Close Ask AI"
                  disabled={busy}
                >
                  <CloseIcon size={18} />
                </button>
              </Tooltip>
            </div>
          )}
        </div>
      </div>

      {marketplaceOpen ? (
        <TemplatesMarketplace
          onClose={() => setMarketplaceOpen(false)}
          onPickTemplate={(template) => {
            setMarketplaceOpen(false);
            onQuickCreate?.('code', template);
          }}
        />
      ) : null}
    </div>
  );
}

/** One dock button: tooltip above, optional flyout anchored to it. */
function DockButton({
  dockKey,
  label,
  shortcut,
  active,
  expanded,
  onClick,
  flyout,
  children,
}: {
  dockKey: string;
  label: string;
  shortcut?: string;
  active?: boolean;
  expanded?: boolean;
  onClick: () => void;
  flyout?: React.ReactNode;
  children: React.ReactNode;
}) {
  const anchorRef = useRef<HTMLDivElement>(null);

  return (
    <FlyoutAnchorContext.Provider value={anchorRef}>
      <div ref={anchorRef} data-dock-key={dockKey} className="relative flex flex-none">
        <Tooltip label={label} shortcut={shortcut} side="top">
          <button
            type="button"
            className="tool-button"
            data-section-toggle
            data-active={Boolean(active)}
            onClick={onClick}
            aria-label={label}
            aria-pressed={flyout === undefined ? Boolean(active) : undefined}
            aria-expanded={flyout !== undefined ? Boolean(expanded) : undefined}
          >
            {children}
          </button>
        </Tooltip>
        {flyout}
      </div>
    </FlyoutAnchorContext.Provider>
  );
}

interface InsertTile {
  id: string;
  label: string;
  color: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

/**
 * The Insert grid: media uploads, the four apps, frames and tables,
 * templates and links — everything the old second and third columns held,
 * filtered by what this role may create.
 */
function buildInsertTiles({
  visible,
  pickTool,
  onQuickCreate,
  onAttachLink,
  openTemplates,
  closeFlyout,
}: {
  visible: (id: ToolId) => boolean;
  pickTool: (id: ToolId) => void;
  onQuickCreate?: (kind: QuickCreateKind, template?: string) => void;
  onAttachLink?: () => void;
  openTemplates: () => void;
  closeFlyout: () => void;
}): InsertTile[] {
  const tiles: InsertTile[] = [];
  const add = (tile: InsertTile, when = true) => {
    if (when) tiles.push(tile);
  };

  const app = (kind: QuickCreateKind, label: string, color: string, Icon: (props: IconProps) => React.ReactElement) =>
    add(
      {
        id: kind,
        label,
        color,
        icon: <Icon size={18} />,
        onSelect: () => {
          closeFlyout();
          onQuickCreate?.(kind);
        },
      },
      Boolean(onQuickCreate) && visible(kind),
    );

  app('document', 'Document', '#2f6bff', DocumentIcon);
  app('spreadsheet', 'Sheet', '#12a39a', SheetIcon);
  app('presentation', 'Slides', '#f76b15', SlidesIcon);
  app('code', 'Code', '#121316', CodeIcon);

  const place = (id: ToolId, label: string, color: string) => {
    const Icon = iconFor(id);
    add(
      { id, label, color, icon: <Icon size={18} />, onSelect: () => pickTool(id) },
      visible(id),
    );
  };

  place('frame', 'Frame', '#55585f');
  place('table', 'Table', '#12a39a');
  place('image', 'Image', '#7c5cff');
  place('video', 'Video', '#e5484d');
  place('audio', 'Audio', '#d4880a');
  place('file', 'File', '#55585f');

  add(
    {
      id: 'templates',
      label: 'Templates',
      color: '#7c5cff',
      icon: <TemplateIcon size={18} />,
      onSelect: openTemplates,
    },
    Boolean(onQuickCreate) && visible('code'),
  );
  add(
    {
      id: 'link',
      label: 'Link',
      color: '#2f6bff',
      icon: <LinkIcon size={18} />,
      onSelect: () => {
        closeFlyout();
        onAttachLink?.();
      },
    },
    Boolean(onAttachLink),
  );

  return tiles;
}

// ---------------------------------------------------------------------------
// Glyphs
// ---------------------------------------------------------------------------

/** Filled four-point sparkle — the AI section's identity. */
function SparkleGlyph({ size = 18 }: { size?: number } = {}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12 2c.6 4.8 2.4 7.4 8 8-5.6.6-7.4 3.2-8 8-.6-4.8-2.4-7.4-8-8 5.6-.6 7.4-3.2 8-8z" />
    </svg>
  );
}

/** Note-plus glyph — the Format section. */
function FormatGlyph() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="3" y="4" width="14" height="16" rx="2.5" />
      <path d="M7 9h6M7 13h4" />
      <path d="M19 8v6M16 11h6" />
    </svg>
  );
}

/** Two-shapes glyph — shapes & lines section. */
function ShapesGlyph() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="3" y="3.5" width="8" height="8" rx="1.5" />
      <circle cx="16.5" cy="7.5" r="3.8" />
      <path d="M8 20.5 12 14h-8z" />
      <path d="m15 14 4 6m0-6-4 6" />
    </svg>
  );
}

/** Curved undo arrow, matching the reference chip. */
function UndoGlyph() {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h9a7 7 0 0 1 7 7v3" />
    </svg>
  );
}

function RedoGlyph() {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="m15 14 5-5-5-5" />
      <path d="M20 9h-9a7 7 0 0 0-7 7v3" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Style panel (Format section)
// ---------------------------------------------------------------------------

function StylePanel({
  style,
  onChange,
}: {
  style: ObjectStyle;
  onChange: (patch: Partial<ObjectStyle>) => void;
}) {
  return (
    <div className="p-1.5">
      <p className="px-2 pb-1 text-[12.5px] font-semibold text-[var(--color-chrome-muted)]">
        Style
      </p>

      <span className="sr-only">Ink</span>
      <div className="flex flex-wrap gap-1.5 px-1 py-1">
        {INK_PALETTE.map((color) => (
          <button
            key={color}
            type="button"
            onClick={() => onChange({ stroke: color })}
            className={cx(
              'h-6 w-6 rounded-full border-2 transition-transform',
              style.stroke === color
                ? 'scale-110 border-white ring-1 ring-[var(--color-accent)]'
                : 'border-transparent hover:scale-105',
            )}
            style={{ backgroundColor: color }}
            aria-label={`Ink ${color}`}
          />
        ))}
      </div>

      <span className="sr-only">Fill</span>
      <div className="flex flex-wrap gap-1.5 px-1 pb-1">
        {FILL_PALETTE.map((color) => (
          <button
            key={color}
            type="button"
            onClick={() =>
              onChange({ fill: color, fillStyle: color === 'transparent' ? 'none' : 'solid' })
            }
            className={cx(
              'h-6 w-6 rounded-md border transition-transform',
              style.fill === color
                ? 'scale-110 border-[var(--color-accent)]'
                : 'border-[var(--color-chrome-border)] hover:scale-105',
            )}
            style={{
              backgroundColor: color === 'transparent' ? 'transparent' : color,
              backgroundImage:
                color === 'transparent'
                  ? 'linear-gradient(45deg, #555 25%, transparent 25%, transparent 75%, #555 75%)'
                  : undefined,
              backgroundSize: color === 'transparent' ? '6px 6px' : undefined,
            }}
            aria-label={`Fill ${color}`}
          />
        ))}
      </div>

      <label
        htmlFor="stroke-width"
        className="block px-2 text-[11px] text-[var(--color-chrome-muted)]"
      >
        Thickness · {style.strokeWidth}
      </label>
      <input
        id="stroke-width"
        type="range"
        min={1}
        max={24}
        step={0.5}
        value={style.strokeWidth}
        onChange={(event) => onChange({ strokeWidth: Number(event.target.value) })}
        className="mx-2 mt-1 w-[calc(100%-1rem)] accent-[var(--color-accent)]"
      />

      <div className="flex gap-1 px-2 pb-1 pt-1">
        {(['solid', 'dashed', 'dotted'] as const).map((dash) => (
          <button
            key={dash}
            type="button"
            onClick={() => onChange({ dash })}
            className={cx(
              'flex-1 rounded px-2 py-1 text-[11px] capitalize transition-colors',
              style.dash === dash
                ? 'bg-[var(--color-accent)] text-white'
                : 'text-[var(--color-chrome-muted)] hover:bg-[var(--color-chrome-hover)]',
            )}
          >
            {dash}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Animate section (Format flyout, second half)
// ---------------------------------------------------------------------------

const ANIMATION_PRESETS = [
  { id: 'none', label: 'None' },
  { id: 'fade', label: 'Fade' },
  { id: 'rise', label: 'Rise' },
  { id: 'grow', label: 'Grow' },
  { id: 'pop', label: 'Pop' },
] as const;

function AnimateSection({
  disabled,
  selectionAnimation,
  onApply,
}: {
  disabled: boolean;
  selectionAnimation: {
    preset: 'none' | 'fade' | 'rise' | 'grow' | 'pop';
    durationMs: number;
    delayMs: number;
  } | null;
  onApply: (
    preset: 'none' | 'fade' | 'rise' | 'grow' | 'pop',
    durationMs: number,
    delayMs: number,
  ) => void;
}) {
  const [preset, setPreset] = useState(selectionAnimation?.preset ?? 'fade');
  const [durationMs, setDurationMs] = useState(selectionAnimation?.durationMs ?? 600);
  const [delayMs, setDelayMs] = useState(selectionAnimation?.delayMs ?? 0);

  return (
    <div className={cx('p-1.5', disabled && 'pointer-events-none opacity-45')}>
      <p className="flex items-center gap-1.5 px-2 pb-1 text-[12.5px] font-semibold text-[var(--color-chrome-muted)]">
        <AnimationIcon size={12} /> Animate {disabled ? '(select objects first)' : ''}
      </p>

      <div className="grid grid-cols-3 gap-1 px-1">
        {ANIMATION_PRESETS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => setPreset(entry.id)}
            className={cx(
              'rounded px-1.5 py-1.5 text-[11px] transition-colors',
              preset === entry.id
                ? 'bg-[var(--color-accent)] text-white'
                : 'text-[var(--color-chrome-muted)] hover:bg-[var(--color-chrome-hover)]',
            )}
          >
            {entry.label}
          </button>
        ))}
      </div>

      <label
        htmlFor="animate-duration"
        className="mt-2 block px-2 text-[11px] text-[var(--color-chrome-muted)]"
      >
        Duration · {(durationMs / 1000).toFixed(2)}s
      </label>
      <input
        id="animate-duration"
        type="range"
        min={200}
        max={3000}
        step={100}
        value={durationMs}
        onChange={(event) => setDurationMs(Number(event.target.value))}
        className="mx-2 mt-1 w-[calc(100%-1rem)] accent-[var(--color-accent)]"
      />

      <label
        htmlFor="animate-delay"
        className="mt-1 block px-2 text-[11px] text-[var(--color-chrome-muted)]"
      >
        Delay · {(delayMs / 1000).toFixed(1)}s
      </label>
      <input
        id="animate-delay"
        type="range"
        min={0}
        max={5000}
        step={100}
        value={delayMs}
        onChange={(event) => setDelayMs(Number(event.target.value))}
        className="mx-2 mt-1 w-[calc(100%-1rem)] accent-[var(--color-accent)]"
      />

      <button
        type="button"
        className="btn btn-primary mt-2 w-full justify-center"
        onClick={() => onApply(preset, durationMs, delayMs)}
      >
        Apply to selection
      </button>
    </div>
  );
}
