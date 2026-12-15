/**
 * The visual theme.
 *
 * §41 asks for a large cream-paper playground with dark, readable UI chrome —
 * explicitly *not* a generic whiteboard. Colours live here as plain values so
 * the Canvas2D renderer and the React chrome stay in step, and so the paper
 * tone is defined once rather than guessed at in twenty components.
 */

export interface CanvasTheme {
  /** Paper base colour. */
  paper: string;
  /** Slightly darker tone used for the vignette at the edges of the viewport. */
  paperEdge: string;
  /** Ruled/grid line colour. Kept very low contrast. */
  rule: string;
  ruleStrong: string;
  /** Default ink colour. */
  ink: string;
  inkSoft: string;
  /** Selection chrome. */
  selection: string;
  selectionFill: string;
  handle: string;
  handleBorder: string;
  /** Frame chrome. */
  frameBorder: string;
  frameLabel: string;
  frameFill: string;
  /** Assigned-frame accent (§12). */
  frameAssigned: string;
  /** Remote-selection outline opacity. */
  remoteSelectionAlpha: number;
}

export const CREAM_THEME: CanvasTheme = {
  // v2 "daylight": a clean, faintly warm off-white with a fine dot grid.
  paper: '#f3f3f0',
  paperEdge: '#ececea',
  rule: 'rgba(24, 26, 34, 0.11)',
  ruleStrong: 'rgba(24, 26, 34, 0.19)',
  ink: '#121316',
  inkSoft: '#55585f',
  selection: '#2f6bff',
  selectionFill: 'rgba(47, 107, 255, 0.08)',
  handle: '#ffffff',
  handleBorder: '#2f6bff',
  frameBorder: '#e2e2dd',
  frameLabel: '#55585f',
  frameFill: '#ffffff',
  frameAssigned: '#12a39a',
  remoteSelectionAlpha: 0.9,
};

export const PLAIN_THEME: CanvasTheme = {
  ...CREAM_THEME,
  paper: '#fafaf9',
  paperEdge: '#f2f2f0',
};

export const BACKGROUNDS = ['CREAM_PAPER', 'PLAIN', 'GRID', 'DOTS', 'RULED'] as const;
export type CanvasBackground = (typeof BACKGROUNDS)[number];

export function themeFor(background: CanvasBackground): CanvasTheme {
  return background === 'PLAIN' ? PLAIN_THEME : CREAM_THEME;
}

/** Sticky-note palette. Names are stored on the object, not raw hex. */
export const STICKY_TONES: Record<string, { fill: string; border: string; ink: string }> = {
  amber: { fill: '#fff0a8', border: '#f1dd84', ink: '#2c2714' },
  rose: { fill: '#ffd8ca', border: '#f2bfac', ink: '#3a2219' },
  sage: { fill: '#cdefdb', border: '#acdcbf', ink: '#17301f' },
  sky: { fill: '#d4e6ff', border: '#b3cdf2', ink: '#16263d' },
  lilac: { fill: '#e4dcff', border: '#cabdf4', ink: '#251d40' },
  sand: { fill: '#efeae0', border: '#dcd4c4', ink: '#2e2a22' },
};

/**
 * Space colours (v2): each top-level frame is a "space" with its own colour,
 * picked deterministically from its id so every client agrees without storing
 * anything. The canvas draws it as the dot before a frame's name; the spaces
 * switcher in the chrome uses the same function.
 */
export const SPACE_PALETTE = [
  '#f76b15',
  '#12a39a',
  '#7c5cff',
  '#2f6bff',
  '#e5484d',
  '#d4880a',
] as const;

export function spaceColor(id: string): string {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) | 0;
  }
  return SPACE_PALETTE[Math.abs(hash) % SPACE_PALETTE.length]!;
}

export const DEFAULT_STICKY_TONE = 'amber';

export function stickyTone(tone: string | undefined) {
  return STICKY_TONES[tone ?? DEFAULT_STICKY_TONE] ?? STICKY_TONES[DEFAULT_STICKY_TONE]!;
}

/** Ink colours offered in the toolbar. */
export const INK_PALETTE = [
  '#2b2724', // graphite
  '#c0392b', // red
  '#d35400', // orange
  '#c9a227', // ochre
  '#2f8f83', // teal
  '#2f6fb0', // blue
  '#6b4fb8', // violet
  '#b5427f', // magenta
  '#5f6b5a', // olive
  '#8a6a4f', // brown
] as const;

export const FILL_PALETTE = [
  'transparent',
  '#ffffff',
  '#f0e6d2',
  '#fbe9a8',
  '#f8d3cf',
  '#d6e6cf',
  '#d2e4f2',
  '#e2d8f0',
] as const;

export const FONT_STACKS: Record<string, string> = {
  sans: '"Figtree", "Segoe UI", system-ui, -apple-system, sans-serif',
  serif: '"Source Serif 4", Georgia, "Times New Roman", serif',
  mono: '"JetBrains Mono", "SF Mono", Consolas, "Liberation Mono", monospace',
  handwriting: '"Caveat", "Bradley Hand", "Segoe Script", cursive',
};

export function fontStack(family: string | undefined): string {
  return FONT_STACKS[family ?? 'sans'] ?? FONT_STACKS.sans!;
}
