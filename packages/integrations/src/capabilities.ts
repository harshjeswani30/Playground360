/**
 * The integration capability vocabulary.
 *
 * A capability is a claim about what a provider *actually permits* through its
 * official developer surface. This list is deliberately honest: a provider
 * declares only the capabilities it can really deliver, because the UI reads
 * these to decide what to offer. A capability listed here but not implemented
 * is a lie the user discovers by clicking (§2 — no fake clones, §49 — do not
 * overpromise).
 *
 * Two rules that drive most of the design:
 *
 *   • `EMBED_EDIT` is almost always absent. Microsoft only grants it to Cloud
 *     Storage Partner Program members via WOPI, and Google does not permit its
 *     editors to be framed at all. Providers therefore expose `OPEN_EXTERNAL`
 *     instead, which hands the user to the real product.
 *
 *   • `EMBED_VIEW` is widely available and is what makes a resource feel
 *     present on the canvas: Office for the web and Google Drive both serve a
 *     read-only preview suitable for an iframe.
 */

export const INTEGRATION_CAPABILITIES = [
  /** OAuth / token based access to the provider. */
  'AUTHENTICATION',
  /** Enumerate what the account can see. */
  'RESOURCE_DISCOVERY',
  /** Create a new native resource of the provider's own type. */
  'RESOURCE_CREATE',
  'RESOURCE_READ',
  'RESOURCE_UPDATE',
  'RESOURCE_DELETE',
  /** Upload a local file into the provider. */
  'FILE_UPLOAD',
  /** Download or export provider content back out. */
  'FILE_DOWNLOAD',
  'FILE_EXPORT',
  /** Read and post comments through the provider's API. */
  'COMMENTS',
  /** Create/revoke share links. */
  'SHARING',
  /** Manage access control on the resource itself. */
  'PERMISSIONS',
  /** Provider serves a read-only preview suitable for an iframe. */
  'EMBED_VIEW',
  /** Provider permits its full editor inside a third-party frame. Rare. */
  'EMBED_EDIT',
  /** Provider exposes a stable URL that opens the real product. */
  'DEEP_LINK',
  /** Opening hands off to the provider's own web/desktop application. */
  'OPEN_EXTERNAL',
  /** Live co-editing surface exposed by the provider. */
  'REALTIME',
  /** Signed event callbacks from the provider. */
  'WEBHOOKS',
  /** Server-side search across the account's resources. */
  'ACTIVITY',
  'SEARCH',
  /** Resource can drive Playground presentation mode. */
  'PRESENTATION',
  'COLLABORATION',
  'AUTOMATION',
] as const;

export type IntegrationCapability = (typeof INTEGRATION_CAPABILITIES)[number];

const CAPABILITY_SET: ReadonlySet<string> = new Set(INTEGRATION_CAPABILITIES);

export function isIntegrationCapability(value: unknown): value is IntegrationCapability {
  return typeof value === 'string' && CAPABILITY_SET.has(value);
}

/**
 * How a resource can be opened.
 *
 * The UI picks the best available mode from the resource's provider; it never
 * assumes every provider behaves alike (§6 — never force every integration into
 * an iframe).
 */
export const LAUNCH_MODES = [
  /** Rendered inside the Playground in a frame. Only with EMBED_VIEW/EMBED_EDIT. */
  'embedded',
  /** Side panel inside the Playground, same constraints as embedded. */
  'in_app_panel',
  /** Playground modal. */
  'modal',
  /** Browser tab — the default for anything requiring a real editor. */
  'new_tab',
  /** Browser popup window. */
  'new_window',
  /** Provider URL scheme that launches a native application (e.g. ms-word:). */
  'deep_link',
  /** A separate desktop application the user already has installed. */
  'external_desktop_app',
] as const;

export type LaunchMode = (typeof LAUNCH_MODES)[number];

/**
 * Resource kinds we can represent.
 *
 * `unknown` exists so an unfamiliar provider type still renders as a card
 * rather than being dropped.
 */
export const RESOURCE_TYPES = [
  'document',
  'spreadsheet',
  'presentation',
  'pdf',
  'image',
  'video',
  'audio',
  'archive',
  'code',
  'design',
  'whiteboard',
  'repository',
  'pull_request',
  'issue',
  'project',
  'board',
  'card',
  'note',
  'page',
  'database',
  'folder',
  'file',
  'meeting',
  'channel',
  'model_3d',
  'diagram',
  'unknown',
] as const;

export type ResourceType = (typeof RESOURCE_TYPES)[number];

const RESOURCE_TYPE_SET: ReadonlySet<string> = new Set(RESOURCE_TYPES);

export function isResourceType(value: unknown): value is ResourceType {
  return typeof value === 'string' && RESOURCE_TYPE_SET.has(value);
}
