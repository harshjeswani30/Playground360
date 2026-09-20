/**
 * Provider brand colours.
 *
 * Lives outside `lib/actions` because a `'use server'` module may only export
 * async functions — a pure lookup table has no business being a server action.
 *
 * The colour is used for the accent band on a resource card, which is the
 * fastest way for a user to tell at a glance which product a card belongs to.
 * These are the vendors' own brand colours.
 */

const ACCENTS: Record<string, string> = {
  google: '#1a73e8',
  microsoft: '#2f6fd0',
  canva: '#00c4cc',
  adobe: '#eb1000',
  figma: '#a259ff',
  autodesk: '#0696d7',
  github: '#24292f',
  slack: '#4a154b',
  teams: '#6264a7',
  zoom: '#2d8cff',
  notion: '#1f1f1f',
  jira: '#0052cc',
  trello: '#0079bf',
  asana: '#f06a6a',
  box: '#0061d5',
  dropbox: '#0061ff',
};

/** Falls back to the Playground's own muted ink for an unknown host. */
const FALLBACK = '#8a7f6d';

export function accentFor(provider: string): string {
  return ACCENTS[provider] ?? FALLBACK;
}
