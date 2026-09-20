import type { IntegrationCapability, LaunchMode, ResourceType } from './capabilities.js';
import type { IntegrationCategory } from './types.js';

/**
 * The extended provider catalogue.
 *
 * Everything here is registered so the marketplace can show an administrator
 * what exists and what each vendor actually permits — but the capability sets
 * are drawn from the vendors' published developer surfaces, and none of them
 * claim an embed their documentation does not offer.
 *
 * These providers currently support **link attachment**: a user pastes a URL
 * from the real product, we identify the provider from the URL, and the
 * Playground renders a first-class card that opens the real thing. That is a
 * genuine integration — it is how the Playground acts as an operating layer
 * over tools it does not own — and it claims nothing more. Full OAuth adapters
 * for these providers are additive: `linkOnly` marks the boundary so the UI
 * never shows a Connect button that would lead nowhere.
 */

export interface CatalogueEntry {
  id: string;
  name: string;
  provider: string;
  category: IntegrationCategory;
  description: string;
  documentationUrl: string;
  icon: string;
  accent: string;
  /** Resource kinds this provider's links can resolve to. */
  supportedResourceTypes: readonly ResourceType[];
  /**
   * Capabilities the vendor's official developer surface genuinely offers.
   * Documented in /docs/integrations/<id>.md with a source link each.
   */
  capabilities: readonly IntegrationCapability[];
  launchModes: readonly LaunchMode[];
  /** Environment keys an OAuth adapter will need once it is implemented. */
  requiredEnv: readonly string[];
  /**
   * URL patterns that identify this provider and the resource id inside them.
   * Used to classify a pasted link without calling the provider.
   */
  urlPatterns: readonly RegExp[];
  /** Extract the provider's resource id from a matching URL. */
  extractId: (url: URL) => string | null;
  /**
   * Build a canonical, always-openable URL from a resource id, for providers
   * whose URLs have several shapes (docs.google.com vs drive.google.com).
   */
  canonicalUrl?: (id: string) => string;
  /**
   * True while this provider is link-only. The UI keys off this to render
   * "Attach a link" instead of "Connect", so no button is ever a dead end.
   */
  linkOnly: true;
}

const CAPS_CORE: IntegrationCapability[] = [
  'RESOURCE_READ',
  'DEEP_LINK',
  'OPEN_EXTERNAL',
  'SEARCH',
];

/** Every entry is link-only today, so the flag is set once by the factory. */
function entry(value: Omit<CatalogueEntry, 'linkOnly'>): CatalogueEntry {
  return { ...value, linkOnly: true };
}

export const CATALOGUE: readonly CatalogueEntry[] = [
  entry({
    id: 'canva',
    name: 'Canva',
    provider: 'Canva',
    category: 'design',
    description: 'Designs, assets and comment threads, opened in Canva.',
    documentationUrl: 'https://www.canva.dev/docs/connect/',
    icon: 'canva',
    accent: '#00c4cc',
    supportedResourceTypes: ['design', 'image', 'video', 'presentation', 'file'],
    capabilities: [
      ...CAPS_CORE,
      'AUTHENTICATION',
      'RESOURCE_DISCOVERY',
      'RESOURCE_CREATE',
      'RESOURCE_UPDATE',
      'FILE_UPLOAD',
      'FILE_EXPORT',
      'COMMENTS',
      'SHARING',
      // Canva serves a read-only design view intended for embedding. The
      // editing surface is not embeddable by third parties.
      'EMBED_VIEW',
      'WEBHOOKS',
    ],
    launchModes: ['new_tab', 'deep_link', 'in_app_panel'],
    requiredEnv: ['CANVA_CLIENT_ID', 'CANVA_CLIENT_SECRET'],
    urlPatterns: [/^www\.canva\.com$/i],
    extractId(url) {
      const match = url.pathname.match(/\/design\/([^/]+)/);
      return match?.[1] ?? null;
    },
  }),

  entry({
    id: 'adobe',
    name: 'Adobe Creative Cloud',
    provider: 'Adobe',
    category: 'design',
    description: 'Photoshop, Illustrator, Acrobat and PDFs through Adobe’s own tools.',
    documentationUrl: 'https://developer.adobe.com/document-services/docs/overview/pdf-embed-api/',
    icon: 'adobe',
    accent: '#ff0000',
    supportedResourceTypes: ['pdf', 'image', 'video', 'design', 'file'],
    capabilities: [
      ...CAPS_CORE,
      'AUTHENTICATION',
      'RESOURCE_DISCOVERY',
      'RESOURCE_READ',
      'FILE_DOWNLOAD',
      'FILE_EXPORT',
      // The PDF Embed API is Adobe's official, free, read-only embedder.
      // There is no supported way to embed Photoshop or Illustrator.
      'EMBED_VIEW',
    ],
    launchModes: ['new_tab', 'deep_link', 'external_desktop_app', 'in_app_panel'],
    requiredEnv: ['ADOBE_CLIENT_ID', 'ADOBE_CLIENT_SECRET'],
    urlPatterns: [/^.*\.adobe\.com$/i, /^.*\.adobelogin\.com$/i],
    extractId(url) {
      const match = url.pathname.match(/\/documents\/([^/]+)/) ?? url.pathname.match(/\/pdf\/([^/]+)/);
      return match?.[1] ?? null;
    },
  }),

  entry({
    id: 'figma',
    name: 'Figma',
    provider: 'Figma',
    category: 'design',
    description: 'Design files and prototypes with comments, previewed inline.',
    documentationUrl: 'https://www.figma.com/developers/embed',
    icon: 'figma',
    accent: '#a259ff',
    supportedResourceTypes: ['design', 'file', 'image'],
    capabilities: [
      ...CAPS_CORE,
      'AUTHENTICATION',
      'RESOURCE_DISCOVERY',
      'RESOURCE_READ',
      'COMMENTS',
      'FILE_EXPORT',
      // Figma publishes an embed endpoint specifically for third-party frames.
      'EMBED_VIEW',
      'WEBHOOKS',
    ],
    launchModes: ['new_tab', 'deep_link', 'in_app_panel'],
    requiredEnv: ['FIGMA_CLIENT_ID', 'FIGMA_CLIENT_SECRET'],
    urlPatterns: [/^www\.figma\.com$/i, /^figma\.com$/i],
    extractId(url) {
      const match = url.pathname.match(/\/(?:file|design|board|proto|slides)\/([^/]+)/);
      return match?.[1] ?? null;
    },
  }),

  entry({
    id: 'autodesk',
    name: 'Autodesk',
    provider: 'Autodesk',
    category: 'engineering',
    description: 'DWG drawings and 3D models through Autodesk Platform Services.',
    documentationUrl: 'https://aps.autodesk.com/developer/overview',
    icon: 'autodesk',
    accent: '#0696d7',
    supportedResourceTypes: ['model_3d', 'diagram', 'file', 'image', 'pdf'],
    capabilities: [
      ...CAPS_CORE,
      'AUTHENTICATION',
      'RESOURCE_DISCOVERY',
      'RESOURCE_READ',
      'FILE_DOWNLOAD',
      // APS Viewer renders translated models in a frame, but a DWG must first
      // be uploaded and translated through the Model Derivative service.
      'EMBED_VIEW',
      'WEBHOOKS',
    ],
    launchModes: ['new_tab', 'deep_link', 'external_desktop_app'],
    requiredEnv: ['AUTODESK_CLIENT_ID', 'AUTODESK_CLIENT_SECRET'],
    urlPatterns: [/^.*\.autodesk\.com$/i, /^.*\.autodesk360\.com$/i],
    extractId(url) {
      const match = url.pathname.match(/\/items\/([^/]+)/) ?? url.pathname.match(/\/docs\/([^/]+)/);
      return match?.[1] ?? null;
    },
  }),

  entry({
    id: 'github',
    name: 'GitHub',
    provider: 'GitHub',
    category: 'engineering',
    description: 'Repositories, pull requests, issues and commit activity.',
    documentationUrl: 'https://docs.github.com/en/rest',
    icon: 'github',
    accent: '#24292f',
    supportedResourceTypes: ['repository', 'pull_request', 'issue', 'code', 'file'],
    capabilities: [
      ...CAPS_CORE,
      'AUTHENTICATION',
      'RESOURCE_DISCOVERY',
      'RESOURCE_READ',
      'RESOURCE_CREATE',
      'RESOURCE_UPDATE',
      'COMMENTS',
      'ACTIVITY',
      'WEBHOOKS',
    ],
    // GitHub has no editor to embed; a repository opens on github.com.
    launchModes: ['new_tab', 'deep_link'],
    requiredEnv: ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'],
    urlPatterns: [/^github\.com$/i],
    extractId(url) {
      const match = url.pathname.match(/^\/([^/]+)\/([^/]+)/);
      return match ? `${match[1]}/${match[2]}` : null;
    },
    canonicalUrl: (id) => `https://github.com/${id}`,
  }),

  entry({
    id: 'slack',
    name: 'Slack',
    provider: 'Slack',
    category: 'communication',
    description: 'Channels and messages, with Playground events posted to a channel.',
    documentationUrl: 'https://api.slack.com/docs',
    icon: 'slack',
    accent: '#4a154b',
    supportedResourceTypes: ['channel', 'file'],
    capabilities: [
      ...CAPS_CORE,
      'AUTHENTICATION',
      'RESOURCE_DISCOVERY',
      'RESOURCE_READ',
      'COMMENTS',
      'WEBHOOKS',
      'AUTOMATION',
    ],
    // Slack is not an embeddable surface; it is a notification destination
    // and a deep link target.
    launchModes: ['new_tab', 'deep_link'],
    requiredEnv: ['SLACK_CLIENT_ID', 'SLACK_CLIENT_SECRET'],
    urlPatterns: [/^.*\.slack\.com$/i],
    extractId(url) {
      const match = url.pathname.match(/\/archives\/([^/]+)/);
      return match?.[1] ?? null;
    },
  }),

  entry({
    id: 'teams',
    name: 'Microsoft Teams',
    provider: 'Microsoft',
    category: 'communication',
    description: 'Teams, channels and meetings reached through Microsoft Graph.',
    documentationUrl: 'https://learn.microsoft.com/en-us/graph/api/resources/teams-api-overview',
    icon: 'teams',
    accent: '#6264a7',
    supportedResourceTypes: ['channel', 'meeting', 'file'],
    capabilities: [
      ...CAPS_CORE,
      'AUTHENTICATION',
      'RESOURCE_DISCOVERY',
      'RESOURCE_READ',
      'COMMENTS',
      'WEBHOOKS',
      'AUTOMATION',
    ],
    launchModes: ['new_tab', 'deep_link'],
    requiredEnv: ['MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET'],
    urlPatterns: [/^teams\.microsoft\.com$/i],
    extractId(url) {
      const match = url.pathname.match(/\/l\/channel\/([^/]+)/);
      return match?.[1] ?? null;
    },
  }),

  entry({
    id: 'zoom',
    name: 'Zoom',
    provider: 'Zoom',
    category: 'communication',
    description: 'Meetings joined from the Playground, with the real Zoom experience.',
    documentationUrl: 'https://developers.zoom.us/docs/meeting-sdk/web/',
    icon: 'zoom',
    accent: '#2d8cff',
    supportedResourceTypes: ['meeting'],
    capabilities: [
      ...CAPS_CORE,
      'AUTHENTICATION',
      'RESOURCE_DISCOVERY',
      'RESOURCE_READ',
      'RESOURCE_CREATE',
      'WEBHOOKS',
      // Zoom's Meeting SDK is an official embeddable client.
      'EMBED_EDIT',
      'EMBED_VIEW',
      'REALTIME',
    ],
    launchModes: ['new_tab', 'deep_link', 'in_app_panel', 'embedded'],
    requiredEnv: ['ZOOM_CLIENT_ID', 'ZOOM_CLIENT_SECRET'],
    urlPatterns: [/^.*\.zoom\.us$/i],
    extractId(url) {
      const match = url.pathname.match(/\/j\/(\d+)/) ?? url.pathname.match(/\/wc\/join\/(\d+)/);
      return match?.[1] ?? null;
    },
  }),

  entry({
    id: 'notion',
    name: 'Notion',
    provider: 'Notion',
    category: 'project_management',
    description: 'Pages and databases, linked into the Playground as live cards.',
    documentationUrl: 'https://developers.notion.com/reference/intro',
    icon: 'notion',
    accent: '#000000',
    supportedResourceTypes: ['page', 'database', 'note', 'file'],
    capabilities: [
      ...CAPS_CORE,
      'AUTHENTICATION',
      'RESOURCE_DISCOVERY',
      'RESOURCE_READ',
      'RESOURCE_CREATE',
      'RESOURCE_UPDATE',
      'COMMENTS',
    ],
    // Notion publishes no third-party editor embed.
    launchModes: ['new_tab', 'deep_link'],
    requiredEnv: ['NOTION_CLIENT_ID', 'NOTION_CLIENT_SECRET'],
    urlPatterns: [/^www\.notion\.so$/i, /^notion\.so$/i],
    extractId(url) {
      const match = url.pathname.match(/([0-9a-f]{32})/i);
      return match?.[1] ?? null;
    },
  }),

  entry({
    id: 'jira',
    name: 'Jira',
    provider: 'Atlassian',
    category: 'project_management',
    description: 'Projects, issues and sprints with real Jira activity.',
    documentationUrl: 'https://developer.atlassian.com/cloud/jira/platform/rest/v3/intro/',
    icon: 'jira',
    accent: '#0052cc',
    supportedResourceTypes: ['project', 'issue', 'board', 'file'],
    capabilities: [
      ...CAPS_CORE,
      'AUTHENTICATION',
      'RESOURCE_DISCOVERY',
      'RESOURCE_READ',
      'RESOURCE_CREATE',
      'RESOURCE_UPDATE',
      'COMMENTS',
      'ACTIVITY',
      'WEBHOOKS',
    ],
    launchModes: ['new_tab', 'deep_link'],
    requiredEnv: ['JIRA_CLIENT_ID', 'JIRA_CLIENT_SECRET'],
    urlPatterns: [/^.*\.atlassian\.net$/i],
    extractId(url) {
      const match = url.pathname.match(/\/browse\/([A-Z][A-Z0-9_]+-\d+)/);
      return match?.[1] ?? null;
    },
  }),

  entry({
    id: 'trello',
    name: 'Trello',
    provider: 'Atlassian',
    category: 'project_management',
    description: 'Boards, lists and cards, opened on Trello.',
    documentationUrl: 'https://developer.atlassian.com/cloud/trello/rest/',
    icon: 'trello',
    accent: '#0079bf',
    supportedResourceTypes: ['board', 'card', 'file'],
    capabilities: [
      ...CAPS_CORE,
      'AUTHENTICATION',
      'RESOURCE_DISCOVERY',
      'RESOURCE_READ',
      'RESOURCE_CREATE',
      'RESOURCE_UPDATE',
      'COMMENTS',
      'WEBHOOKS',
    ],
    launchModes: ['new_tab', 'deep_link'],
    requiredEnv: ['TRELLO_API_KEY', 'TRELLO_API_SECRET'],
    urlPatterns: [/^trello\.com$/i],
    extractId(url) {
      const match = url.pathname.match(/\/[bc]\/([^/]+)/);
      return match?.[1] ?? null;
    },
  }),

  entry({
    id: 'asana',
    name: 'Asana',
    provider: 'Asana',
    category: 'project_management',
    description: 'Projects, tasks and assignees with real Asana activity.',
    documentationUrl: 'https://developers.asana.com/reference/rest-api-reference',
    icon: 'asana',
    accent: '#f06a6a',
    supportedResourceTypes: ['project', 'file'],
    capabilities: [
      ...CAPS_CORE,
      'AUTHENTICATION',
      'RESOURCE_DISCOVERY',
      'RESOURCE_READ',
      'RESOURCE_CREATE',
      'RESOURCE_UPDATE',
      'COMMENTS',
      'ACTIVITY',
      'WEBHOOKS',
    ],
    launchModes: ['new_tab', 'deep_link'],
    requiredEnv: ['ASANA_CLIENT_ID', 'ASANA_CLIENT_SECRET'],
    urlPatterns: [/^app\.asana\.com$/i],
    extractId(url) {
      const match = url.pathname.match(/\/(?:0\/)?(\d+)(?:\/\d+)?/);
      return match?.[1] ?? null;
    },
  }),

  entry({
    id: 'box',
    name: 'Box',
    provider: 'Box',
    category: 'storage',
    description: 'Files and folders with comments, previewed or opened in Box.',
    documentationUrl: 'https://developer.box.com/reference/',
    icon: 'box',
    accent: '#0061d5',
    supportedResourceTypes: ['file', 'folder', 'pdf', 'image', 'document', 'spreadsheet', 'presentation'],
    capabilities: [
      ...CAPS_CORE,
      'AUTHENTICATION',
      'RESOURCE_DISCOVERY',
      'RESOURCE_READ',
      'RESOURCE_CREATE',
      'RESOURCE_UPDATE',
      'RESOURCE_DELETE',
      'FILE_UPLOAD',
      'FILE_DOWNLOAD',
      'COMMENTS',
      'SHARING',
      'PERMISSIONS',
      // Box Embed is Box's official iframe product.
      'EMBED_VIEW',
      'EMBED_EDIT',
      'WEBHOOKS',
    ],
    launchModes: ['new_tab', 'deep_link', 'in_app_panel', 'embedded'],
    requiredEnv: ['BOX_CLIENT_ID', 'BOX_CLIENT_SECRET'],
    urlPatterns: [/^.*\.box\.com$/i],
    extractId(url) {
      const match = url.pathname.match(/\/(?:file|folder|s)\/([^/]+)/);
      return match?.[1] ?? null;
    },
  }),

  entry({
    id: 'dropbox',
    name: 'Dropbox',
    provider: 'Dropbox',
    category: 'storage',
    description: 'Files and folders with search and preview.',
    documentationUrl: 'https://www.dropbox.com/developers/documentation/http/overview',
    icon: 'dropbox',
    accent: '#0061ff',
    supportedResourceTypes: ['file', 'folder', 'pdf', 'image', 'document', 'spreadsheet', 'presentation'],
    capabilities: [
      ...CAPS_CORE,
      'AUTHENTICATION',
      'RESOURCE_DISCOVERY',
      'RESOURCE_READ',
      'RESOURCE_CREATE',
      'FILE_UPLOAD',
      'FILE_DOWNLOAD',
      'SHARING',
      'PERMISSIONS',
      // Dropbox Embedder is the official preview surface.
      'EMBED_VIEW',
      'WEBHOOKS',
    ],
    launchModes: ['new_tab', 'deep_link', 'in_app_panel'],
    requiredEnv: ['DROPBOX_CLIENT_ID', 'DROPBOX_CLIENT_SECRET'],
    urlPatterns: [/^www\.dropbox\.com$/i],
    extractId(url) {
      const match = url.pathname.match(/\/scl\/(?:fi|fo)\/([^/]+)/);
      return match?.[1] ?? null;
    },
  }),
];

const BY_ID = new Map(CATALOGUE.map((item) => [item.id, item]));

export function catalogueEntry(id: string): CatalogueEntry | null {
  return BY_ID.get(id) ?? null;
}

export function catalogueIds(): string[] {
  return [...BY_ID.keys()];
}

/**
 * Identifies the provider behind a pasted URL.
 *
 * Returns null when nothing matches — an unrecognised link is still attachable
 * as a generic URL resource, it simply has no provider-specific metadata.
 */
export function identifyProvider(url: URL): CatalogueEntry | null {
  for (const item of CATALOGUE) {
    if (item.urlPatterns.some((pattern) => pattern.test(url.hostname))) return item;
  }
  return null;
}
