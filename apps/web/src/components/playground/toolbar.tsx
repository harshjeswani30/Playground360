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
  ChatIcon,
  CircleIcon,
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
import type { ToolbarColumns } from './top-bar';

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
  /** Opens the room chat panel — the palette's first section. */
  onOpenChat?: () => void;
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
  /** CanUndo/Redo, surfaced on the history chip under the palette. */
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** Which columns are shown — ticked from the Commands dropdown. */
  visibleColumns: ToolbarColumns;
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

    let left = rect.right + 8;
    if (left + menuWidth > window.innerWidth - margin) left = rect.left - menuWidth - 8;
    const top = Math.max(margin, Math.min(rect.top, window.innerHeight - menuHeight - margin));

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
      className={`panel-chrome animate-in fixed z-[60] max-h-[min(32rem,calc(100dvh-1.5rem))] overflow-y-auto p-1.5 chrome-scroll ${width}`}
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
  onOpenChat,
  onApplyAnimation,
  selectionAnimation,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  visibleColumns,
}: ToolbarProps) {
  const [openSection, setOpenSection] = useState<string | null>(null);
  const [marketplaceOpen, setMarketplaceOpen] = useState(false);
  const closeFlyout = () => setOpenSection(null);
  const toggleSection = (id: string) => setOpenSection((current) => (current === id ? null : id));

  const visible = (id: ToolId): boolean => {
    const capability = TOOLS[id].capability;
    return !capability || can(capability as Capability);
  };

  /** The currently active top-level section, so its button reads as pressed. */
  const activeSection =
    tool === 'hand'
      ? 'select'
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
              : null;

  const pickTool = (id: ToolId) => {
    closeFlyout();
    onToolChange(id);
  };

  /** A subsection row for a real placement/draw tool. */
  const toolRow = (id: ToolId) => {
    const Icon = iconFor(id);
    const definition = TOOLS[id];
    const label = UPLOAD_TOOLS.has(id) ? `Add ${definition.label.toLowerCase()}` : definition.label;
    return (
      <FlyoutRow
        key={id}
        icon={<Icon size={16} />}
        label={label}
        shortcut={definition.shortcut.toUpperCase()}
        active={tool === id}
        onClick={() => pickTool(id)}
      />
    );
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

  return (
    <div className="overlay top-1/2 left-3 flex -translate-y-1/2 items-start gap-1.5">
      {/* ---- column 1: the eight sections, history chip detached below ---- */}
      {visibleColumns.tools ? (
        <div className="flex flex-col items-center gap-2">
          <div className="toolbar toolbar-sections">
            {/* 1 — AI chat */}
            <SectionButton
              id="ai"
              label="AI chat"
              open={openSection === 'ai'}
              active={openSection === 'ai'}
              onToggle={() => {
                closeFlyout();
                onOpenChat?.();
              }}
              icon={<SparkleGlyph />}
            />

            {/* 2 — Select / Hand toggle: click for select, click again for hand. */}
            <SectionButton
              id="select"
              label={tool === 'hand' ? 'Pan (click to select)' : 'Select (click to pan)'}
              open={false}
              active={activeSection === 'select'}
              onToggle={() => onToolChange(tool === 'hand' ? 'select' : 'hand')}
              icon={tool === 'hand' ? <HandIcon size={18} /> : <CursorIcon size={18} />}
            />

            {/* 3 — Format: style + animation subsection. */}
            <SectionButton
              id="format"
              label="Format"
              open={openSection === 'format'}
              active={openSection === 'format'}
              onToggle={() => toggleSection('format')}
              icon={<FormatGlyph />}
            >
              {openSection === 'format' ? (
                <FlyoutMenu open onClose={closeFlyout} width="w-56">
                  {styleEnabled ? <StylePanel style={style} onChange={onStyleChange} /> : null}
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
              ) : null}
            </SectionButton>

            {/* 4 — Templates: the marketplace overlay. */}
            <SectionButton
              id="templates"
              label="Templates"
              open={false}
              active={marketplaceOpen}
              onToggle={() => {
                closeFlyout();
                setMarketplaceOpen(true);
              }}
              icon={<FrameIcon size={18} />}
            />

            {/* 5 — Sticky note: colour grid subsection. */}
            {visible('sticky') ? (
              <SectionButton
                id="sticky"
                label="Sticky note"
                open={openSection === 'sticky'}
                active={activeSection === 'sticky' || openSection === 'sticky'}
                onToggle={() => toggleSection('sticky')}
                icon={<StickyIcon size={18} />}
              >
                {openSection === 'sticky' ? (
                  <FlyoutMenu open onClose={closeFlyout} width="w-56">
                    <div className="grid grid-cols-2 gap-2 p-1.5">
                      {[...STICKY_SWATCHES, ...STICKY_NEUTRALS].map((swatch) => (
                        <button
                          key={swatch.tone}
                          type="button"
                          className={cx(
                            'h-14 rounded-md border-2 transition-transform',
                            stickyTone === swatch.tone
                              ? 'scale-[1.03] border-[var(--color-accent)] ring-2 ring-[var(--color-accent)]/30'
                              : 'border-black/10 hover:scale-[1.02]',
                          )}
                          style={{ backgroundColor: swatch.fill }}
                          aria-label={`Sticky ${swatch.tone}`}
                          aria-pressed={stickyTone === swatch.tone}
                          onClick={() => {
                            onStickyToneChange(swatch.tone);
                            pickTool('sticky');
                          }}
                        />
                      ))}
                    </div>
                    <div className="p-1.5">
                      <button
                        type="button"
                        className="btn btn-secondary w-full justify-center"
                        onClick={() => {
                          onStickyToneChange('sand');
                          pickTool('sticky');
                        }}
                      >
                        <StickyIcon size={14} /> Place sticky note
                      </button>
                    </div>
                  </FlyoutMenu>
                ) : null}
              </SectionButton>
            ) : null}

            {/* 6 — Text: acts immediately, no subsection. */}
            {visible('text') ? (
              <SectionButton
                id="text"
                label="Text"
                open={false}
                active={activeSection === 'text'}
                onToggle={() => pickTool('text')}
                icon={<TextIcon size={18} />}
              />
            ) : null}

            {/* 7 — Shapes & lines. */}
            {shapesItems.length > 0 ? (
              <SectionButton
                id="shapes"
                label="Shapes & lines"
                open={openSection === 'shapes'}
                active={activeSection === 'shapes' || openSection === 'shapes'}
                onToggle={() => toggleSection('shapes')}
                icon={<ShapesGlyph />}
              >
                {openSection === 'shapes' ? (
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
                ) : null}
              </SectionButton>
            ) : null}

            {/* 8 — Freehand drawing. */}
            {drawItems.length > 0 ? (
              <SectionButton
                id="draw"
                label="Draw"
                open={openSection === 'draw'}
                active={activeSection === 'draw' || openSection === 'draw'}
                onToggle={() => toggleSection('draw')}
                icon={<PenIcon size={18} />}
              >
                {openSection === 'draw' ? (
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
                      {[style.stroke, ...INK_PALETTE.slice(0, 2)].map((color, index) => (
                        <button
                          key={`${color}-${index}`}
                          type="button"
                          className={cx(
                            'h-8 w-8 rounded-full border-2 transition-transform',
                            style.stroke === color
                              ? 'scale-110 border-[var(--color-accent)]'
                              : 'border-black/10 hover:scale-105',
                          )}
                          style={{ backgroundColor: color }}
                          aria-label={`Ink ${color}`}
                          onClick={() => onStyleChange({ stroke: color })}
                        />
                      ))}
                    </div>
                  </FlyoutMenu>
                ) : null}
              </SectionButton>
            ) : null}
          </div>

          {/* ---- history: its own box, detached below the sections column ----- */}
          <div className="toolbar flex-col" role="group" aria-label="History">
            <Tooltip label="Undo" shortcut="⌘Z" side="right">
              <button
                type="button"
                className="tool-button"
                onClick={onUndo}
                disabled={!canUndo}
                aria-label="Undo"
              >
                <UndoGlyph />
              </button>
            </Tooltip>
            <Tooltip label="Redo" shortcut="⌘⇧Z" side="right">
              <button
                type="button"
                className="tool-button"
                onClick={onRedo}
                disabled={!canRedo}
                aria-label="Redo"
              >
                <RedoGlyph />
              </button>
            </Tooltip>
          </div>
        </div>
      ) : null}

      {/* ---- column 2 & 3: media and apps, unchanged ---------------------- */}
      {visibleColumns.media ? (
        <MediaColumn
          can={can}
          tool={tool}
          onToolChange={onToolChange}
          onQuickCreate={onQuickCreate}
        />
      ) : null}
      {visibleColumns.apps ? (
        <AppsColumn can={can} onQuickCreate={onQuickCreate} onAttachLink={onAttachLink} />
      ) : null}

      {marketplaceOpen ? (
        <TemplatesMarketplace
          onClose={() => setMarketplaceOpen(false)}
          onPickTemplate={(template) => {
            setMarketplaceOpen(false);
            onQuickCreate?.('code', template);
          }}
        />
      ) : null}

      {/* Selection actions follow the palette; they are also in the context menu. */}
      {selectionCount > 0 ? (
        <div className="toolbar toolbar-sections">
          <Tooltip label="Lock" side="right">
            <button
              type="button"
              className="tool-button"
              onClick={onLock}
              aria-label="Lock selection"
            >
              <LockIcon size={16} />
            </button>
          </Tooltip>
          <Tooltip label="Delete" shortcut="Del" side="right">
            <button
              type="button"
              className="tool-button hover:text-[#e08a80]"
              onClick={onDelete}
              aria-label="Delete selection"
            >
              <TrashIcon size={16} />
            </button>
          </Tooltip>
        </div>
      ) : null}
    </div>
  );
}

/** A single top-level section: a round button with an optional flyout. */
function SectionButton({
  id,
  label,
  icon,
  open,
  active,
  onToggle,
  children,
}: {
  id: string;
  label: string;
  icon: React.ReactNode;
  open: boolean;
  active: boolean;
  onToggle: () => void;
  children?: React.ReactNode;
}) {
  const anchorRef = useRef<HTMLDivElement>(null);

  return (
    <FlyoutAnchorContext.Provider value={anchorRef}>
      <div key={id} ref={anchorRef} className="relative">
        <Tooltip label={label} side="right">
          <button
            type="button"
            className="tool-button"
            data-section-toggle
            data-active={active || open}
            onClick={onToggle}
            aria-label={label}
            aria-expanded={children ? open : undefined}
          >
            {icon}
          </button>
        </Tooltip>
        {children}
      </div>
    </FlyoutAnchorContext.Provider>
  );
}

/** Column 2 — media and content. */
function MediaColumn({
  can,
  tool,
  onToolChange,
  onQuickCreate,
}: {
  can: (capability: Capability) => boolean;
  tool: ToolId;
  onToolChange: (id: ToolId) => void;
  onQuickCreate?: (kind: QuickCreateKind, template?: string) => void;
}) {
  const visible = (id: ToolId): boolean => {
    const capability = TOOLS[id].capability;
    return !capability || can(capability as Capability);
  };

  const items = (['image', 'video', 'audio', 'file'] as ToolId[]).filter(visible);
  if (items.length === 0) return null;

  return (
    <div className="toolbar toolbar-sections" aria-label="Media">
      {items.map((id) => {
        const Icon = iconFor(id);
        const definition = TOOLS[id];
        const label = `Add ${definition.label.toLowerCase()}`;
        return (
          <Tooltip key={id} label={label} shortcut={definition.shortcut} side="right">
            <button
              type="button"
              className="tool-button"
              data-active={tool === id}
              onClick={() => onToolChange(id)}
              aria-label={label}
              aria-pressed={tool === id}
            >
              <Icon size={17} />
            </button>
          </Tooltip>
        );
      })}
      <Tooltip label="Templates" side="right">
        <button
          type="button"
          className="tool-button"
          onClick={() => onQuickCreate?.('code', 'blank')}
          aria-label="Templates"
        >
          <TemplateIcon size={17} />
        </button>
      </Tooltip>
    </div>
  );
}

/** Column 3 — apps and integrations. */
function AppsColumn({
  can,
  onQuickCreate,
  onAttachLink,
}: {
  can: (capability: Capability) => boolean;
  onQuickCreate?: (kind: QuickCreateKind, template?: string) => void;
  onAttachLink?: () => void;
}) {
  const visible = (id: ToolId): boolean => {
    const capability = TOOLS[id].capability;
    return !capability || can(capability as Capability);
  };

  const items = (['document', 'spreadsheet', 'presentation', 'code'] as ToolId[]).filter(visible);

  return (
    <div className="toolbar toolbar-sections" aria-label="Apps">
      {items.map((id) => {
        const Icon = iconFor(id);
        const label = `New ${TOOLS[id].label.toLowerCase()}`;
        return (
          <Tooltip key={id} label={label} shortcut={TOOLS[id].shortcut} side="right">
            <button
              type="button"
              className="tool-button"
              onClick={() => onQuickCreate?.(id as QuickCreateKind)}
              aria-label={label}
            >
              <Icon size={17} />
            </button>
          </Tooltip>
        );
      })}
      <Tooltip label="Attach from an integration" side="right">
        <button
          type="button"
          className="tool-button"
          onClick={() => onAttachLink?.()}
          aria-label="Attach from an integration"
        >
          <LinkIcon size={17} />
        </button>
      </Tooltip>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Glyphs
// ---------------------------------------------------------------------------

/** Filled four-point sparkle — the AI section's identity. */
function SparkleGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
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
      <p className="px-2 pb-1 text-[10px] font-semibold tracking-wide text-[var(--color-chrome-muted)] uppercase">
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
      <p className="flex items-center gap-1.5 px-2 pb-1 text-[10px] font-semibold tracking-wide text-[var(--color-chrome-muted)] uppercase">
        <AnimationIcon size={11} /> Animate {disabled ? '· select objects first' : ''}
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
