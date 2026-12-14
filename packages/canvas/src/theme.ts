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
  /**
   * Solid ink for the dot and graph grids. The renderer sets each level's
   * opacity itself, so levels can fade smoothly as the canvas zooms.
   */
  gridInk: string;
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
  paper: '#f7f1e3',
  paperEdge: '#efe7d5',
  rule: 'rgba(120, 104, 80, 0.10)',
  ruleStrong: 'rgba(120, 104, 80, 0.18)',
  gridInk: 'rgb(120, 104, 80)',
  ink: '#2b2724',
  inkSoft: '#6b6259',
  selection: '#3d7fbf',
  selectionFill: 'rgba(61, 127, 191, 0.10)',
  handle: '#ffffff',
  handleBorder: '#3d7fbf',
  frameBorder: '#c9bfae',
  frameLabel: '#6b6259',
  frameFill: '#fffdf7',
  frameAssigned: '#2f8f83',
  remoteSelectionAlpha: 0.9,
};

export const PLAIN_THEME: CanvasTheme = {
  ...CREAM_THEME,
  paper: '#fbfaf8',
  paperEdge: '#f4f2ee',
};

export const BACKGROUNDS = ['CREAM_PAPER', 'PLAIN', 'GRID', 'DOTS', 'RULED'] as const;
export type CanvasBackground = (typeof BACKGROUNDS)[number];

export function themeFor(background: CanvasBackground): CanvasTheme {
  return background === 'PLAIN' ? PLAIN_THEME : CREAM_THEME;
}

/** Sticky-note palette. Names are stored on the object, not raw hex. */
export const STICKY_TONES: Record<string, { fill: string; border: string; ink: string }> = {
  amber: { fill: '#fbe9a8', border: '#e8d183', ink: '#3a3222' },
  rose: { fill: '#f8d3cf', border: '#e6b3ad', ink: '#3f2724' },
  sage: { fill: '#d6e6cf', border: '#b6cfab', ink: '#243024' },
  sky: { fill: '#d2e4f2', border: '#adc9de', ink: '#22313d' },
  lilac: { fill: '#e2d8f0', border: '#c4b5dc', ink: '#2e2739' },
  sand: { fill: '#ece2cf', border: '#d5c7ac', ink: '#352f24' },
};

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
  sans: '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif',
  serif: '"Source Serif 4", Georgia, "Times New Roman", serif',
  mono: '"JetBrains Mono", "SF Mono", Consolas, "Liberation Mono", monospace',
  handwriting: '"Caveat", "Bradley Hand", "Segoe Script", cursive',
};

export function fontStack(family: string | undefined): string {
  return FONT_STACKS[family ?? 'sans'] ?? FONT_STACKS.sans!;
}
