import type { ResourceType } from './capabilities.js';
import { CATALOGUE, identifyProvider, type CatalogueEntry } from './catalogue.js';
import type { ExternalResource, LaunchResult } from './types.js';

/**
 * Link resources.
 *
 * A pasted URL from a real product is a first-class Playground resource: we
 * identify the provider from the hostname, label the card with the provider's
 * name and colour, and the Open action goes to the real thing.
 *
 * This is the honest half of "integration" for the fourteen providers whose
 * full OAuth adapters are not built yet. It claims nothing it cannot do — no
 * Connect button, no fabricated metadata — while still making the Playground a
 * genuine operating layer over tools it does not own.
 *
 * Metadata is only ever copied from the URL itself. We never fetch the page to
 * scrape a title: that would be exactly the "browser automation imitating an
 * API" the spec prohibits, and it would misrepresent scraped text as
 * provider-supplied data (§2).
 */

export const LINK_PROVIDER_ID = 'link';

export interface LinkResourceInput {
  url: string;
  /** Optional title the user typed. Falls back to a readable URL segment. */
  title?: string | null;
}

export interface ParsedLink {
  url: string;
  hostname: string;
  entry: CatalogueEntry | null;
  providerId: string;
  providerName: string;
  accent: string;
  resourceType: ResourceType;
  externalId: string;
  name: string;
  externalUrl: string;
  embedUrl: string | null;
  launchMode: 'new_tab' | 'in_app_panel';
  capabilityNotes: string[];
}

/**
 * Normalises a pasted string into a URL.
 *
 * Accepts a bare `figma.com/file/abc` the way a person would paste it, and
 * rejects anything that is not http(s) — a `javascript:` or `file:` URL must
 * never become a canvas object.
 */
export function parseLinkUrl(input: string): URL {
  const trimmed = input.trim();
  if (!trimmed) throw new Error('Paste a link first.');

  // Anything that already carries a scheme is judged on that scheme rather
  // than having one prepended. Without this, `file:///etc/passwd` would become
  // `https://file//etc/passwd` — a silently different URL from the one the
  // user pasted, which is worse than an error.
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);

  if (hasScheme && !/^https?:/i.test(trimmed)) {
    throw new Error('Only http and https links can be attached.');
  }

  const withScheme = hasScheme ? trimmed : `https://${trimmed}`;

  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error('That does not look like a link.');
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Only http and https links can be attached.');
  }

  return url;
}

/**
 * Derives a readable name from a URL without fetching it.
 *
 * `.../design/DAF123/marketing-campaign` becomes "marketing campaign"; when
 * nothing readable exists, the hostname is used so the card is never blank.
 */
export function nameFromUrl(url: URL): string {
  const segments = url.pathname.split('/').filter(Boolean);

  // Walk backwards: the most specific human-readable slug is usually last.
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const segment = decodeURIComponent(segments[i]!);
    if (/^[0-9a-f-]{16,}$/i.test(segment)) continue; // an opaque id
    if (/^\d+$/.test(segment)) continue; // a numeric id
    if (segment.length < 3) continue;

    const readable = segment.replace(/[-_]+/g, ' ').replace(/\.(html?|php|aspx?)$/i, '').trim();
    if (readable) return readable.slice(0, 120);
  }

  return url.hostname.replace(/^www\./, '');
}

/** Infers a resource type for a link we cannot ask the provider about. */
export function inferLinkResourceType(url: URL, entry: CatalogueEntry | null): ResourceType {
  const path = url.pathname.toLowerCase();

  if (entry) {
    if (/dwg|dxf|rvt|ifc/.test(path)) return 'model_3d';
    if (/\/design\//.test(path) && entry.id === 'canva') return 'design';
    if (/\/file\//.test(path) && entry.id === 'figma') return 'design';
    if (/\/pull\//.test(path)) return 'pull_request';
    if (/\/issues\//.test(path)) return 'issue';
    if (/\/browse\//.test(path)) return 'issue';
    if (/\/repository|^\/[^/]+\/[^/]+$/.test(path) && entry.id === 'github') return 'repository';
    if (/\/board\//.test(path)) return 'board';
    if (/\/j\//.test(path)) return 'meeting';
    if (/\/archives\//.test(path)) return 'channel';
    return entry.supportedResourceTypes[0] ?? 'file';
  }

  if (/\.pdf($|\?)/.test(path)) return 'pdf';
  if (/\.(png|jpe?g|gif|webp|svg|avif)($|\?)/.test(path)) return 'image';
  if (/\.(mp4|mov|webm)($|\?)/.test(path)) return 'video';
  if (/\.(mp3|wav|ogg)($|\?)/.test(path)) return 'audio';
  if (/\.(zip|tar|gz|7z)($|\?)/.test(path)) return 'archive';
  if (/\.(docx?|odt)($|\?)/.test(path)) return 'document';
  if (/\.(xlsx?|csv|ods)($|\?)/.test(path)) return 'spreadsheet';
  if (/\.(pptx?|odp)($|\?)/.test(path)) return 'presentation';

  return 'file';
}

/**
 * Builds an embeddable URL where the provider documents one.
 *
 * Only Figma and Canva publish an embed endpoint that accepts an arbitrary
 * resource by id. Everything else is deliberately null: an `iframe` pointed at
 * a page that sends `X-Frame-Options: DENY` renders a blank box, and a blank
 * box labelled "preview" is worse than an honest Open button.
 */
export function embedUrlFor(url: URL, entry: CatalogueEntry | null): string | null {
  if (!entry) return null;

  if (entry.id === 'figma') {
    const match = url.pathname.match(/\/(?:file|design|board|proto|slides)\/([^/]+)/);
    if (match) {
      return `https://www.figma.com/embed?embed_host=playground&url=${encodeURIComponent(
        url.toString(),
      )}`;
    }
  }

  if (entry.id === 'canva') {
    const match = url.pathname.match(/\/design\/([^/]+)/);
    if (match) {
      // Canva's documented read-only view.
      return `https://www.canva.com/design/${match[1]}/view?embed`;
    }
  }

  return null;
}

/** Noted in the UI so a user knows exactly what to expect from Open. */
export function capabilityNotesFor(entry: CatalogueEntry | null): string[] {
  if (!entry) return ['Opens at the original address in a new tab.'];

  const notes: string[] = ['Opens in a new tab.'];
  if (entry.capabilities.includes('EMBED_VIEW')) {
    notes.push('A read-only preview can be shown on the canvas.');
  }
  if (!entry.capabilities.includes('EMBED_EDIT') && !entry.capabilities.includes('EMBED_VIEW')) {
    notes.push(`${entry.provider} does not allow this to be embedded, so it opens as a link.`);
  }
  return notes;
}

export function parseLink(input: LinkResourceInput): ParsedLink {
  const url = parseLinkUrl(input.url);
  const entry = identifyProvider(url);
  const externalId = entry?.extractId(url) ?? null;

  const resourceType = inferLinkResourceType(url, entry);
  const name = (input.title?.trim() || nameFromUrl(url)).slice(0, 200);

  return {
    url: url.toString(),
    hostname: url.hostname,
    entry,
    providerId: entry?.id ?? LINK_PROVIDER_ID,
    providerName: entry ? entry.name : url.hostname.replace(/^www\./, ''),
    accent: entry?.accent ?? '#8a7f6d',
    resourceType,
    externalId: externalId ?? url.toString(),
    name,
    externalUrl: entry?.canonicalUrl && externalId ? entry.canonicalUrl(externalId) : url.toString(),
    embedUrl: embedUrlFor(url, entry),
    launchMode: embedUrlFor(url, entry) ? 'in_app_panel' : 'new_tab',
    capabilityNotes: capabilityNotesFor(entry),
  };
}

/** Converts a parsed link into the shared resource shape. */
export function linkToExternalResource(link: ParsedLink, provider = link.providerId): ExternalResource {
  return {
    externalId: link.externalId,
    provider,
    resourceType: link.resourceType,
    name: link.name,
    description: null,
    mimeType: null,
    sizeBytes: null,
    externalUrl: link.externalUrl,
    embedUrl: link.embedUrl,
    thumbnailUrl: null,
    ownerName: null,
    ownerId: null,
    launchMode: link.launchMode,
    capabilities: link.entry
      ? [...link.entry.capabilities]
      : ['RESOURCE_READ', 'DEEP_LINK', 'OPEN_EXTERNAL'],
    modifiedAt: null,
    createdAt: null,
    metadata: {
      hostname: link.hostname,
      providerName: link.providerName,
      accent: link.accent,
      linkOnly: true,
      notes: link.capabilityNotes,
    },
    permissions: [],
  };
}

export function resolveLinkLaunch(resource: ExternalResource): LaunchResult {
  const url = resource.externalUrl;
  if (!url) throw new Error('This resource has no URL to open.');

  return {
    mode: resource.embedUrl ? 'in_app_panel' : 'new_tab',
    url,
    requiresNavigation: !resource.embedUrl,
    note: 'Opens in the original application, in your own account.',
  };
}

/** Provider entries for the marketplace, in catalogue order. */
export function catalogueProviders(): readonly CatalogueEntry[] {
  return CATALOGUE;
}
