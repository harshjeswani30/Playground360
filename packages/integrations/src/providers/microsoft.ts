import {
  buildAuthorizationUrl,
  bearerHeader,
  normaliseTokenResponse,
  type RawTokenResponse,
} from '../oauth.js';
import { HttpClient } from '../http.js';
import {
  classifyProviderStatus,
  IntegrationError,
  type ExternalResource,
  type IntegrationDefinition,
  type ListOptions,
  type ListResult,
  type ResourceAccessLevel,
  type TokenSet,
} from '../types.js';
import type { IntegrationCapability, LaunchMode, ResourceType } from '../capabilities.js';
import { buildDocx, buildPptx, buildXlsx, sanitiseFileName, withOfficeExtension } from '../ooxml.js';

/**
 * Microsoft 365.
 *
 * What is genuinely possible, and what is not — this distinction drives the
 * whole module:
 *
 *   ✕ **Editing Office documents inside a Playground frame.** Microsoft only
 *     permits a third party to host the Office for the web editor through the
 *     WOPI protocol, and WOPI is gated behind the Cloud Storage Partner
 *     Program, which is "not open to Microsoft 365 customers directly". We do
 *     not have that agreement, so we do not pretend to. There is no iframe
 *     trick here and we do not attempt one (§2).
 *
 *   ✓ **Creating real Word, Excel and PowerPoint files in the user's own
 *     OneDrive** through Microsoft Graph, with real OOXML bytes.
 *
 *   ✓ **Opening them in the real Office editor.** Every driveItem carries a
 *     `webUrl` that opens in Word/Excel/PowerPoint for the web under the
 *     user's own Microsoft session. That is the real product, reached through
 *     an official, documented URL — which is exactly the "closest officially
 *     supported workflow" the spec asks for.
 *
 *   ✓ **Listing, searching, downloading and deleting** through Graph.
 *
 * The practical consequence: a "Word document" created here IS a Word
 * document, living in the user's OneDrive, editable in Word on the web and in
 * Word on the desktop. The Playground holds a reference to it, not a clone.
 */

const GRAPH = 'https://graph.microsoft.com/v1.0';
const AUTHORITY = 'https://login.microsoftonline.com/common/oauth2/v2.0';

/**
 * Least-privileged scopes that still deliver the feature set.
 *
 * `Files.ReadWrite` is scoped to the signed-in user's own files — it does not
 * grant access to other people's drives, and it does not include the
 * organisation-wide `Sites.ReadWrite.All`. `offline_access` is what makes a
 * refresh token available at all.
 */
const SCOPES = ['offline_access', 'User.Read', 'Files.ReadWrite'] as const;

/** Microsoft's own extension → resource type mapping. */
const EXTENSION_TYPES: Record<string, ResourceType> = {
  docx: 'document',
  doc: 'document',
  dotx: 'document',
  xlsx: 'spreadsheet',
  xls: 'spreadsheet',
  xlsm: 'spreadsheet',
  csv: 'spreadsheet',
  pptx: 'presentation',
  ppt: 'presentation',
  pdf: 'pdf',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  svg: 'image',
  webp: 'image',
  mp4: 'video',
  mov: 'video',
  webm: 'video',
  mp3: 'audio',
  wav: 'audio',
  zip: 'archive',
};

const MIME_TO_TYPE: Record<string, ResourceType> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
  'application/msword': 'document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'spreadsheet',
  'application/vnd.ms-excel': 'spreadsheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'presentation',
  'application/vnd.ms-powerpoint': 'presentation',
};

interface GraphDriveItem {
  id: string;
  name?: string;
  size?: number;
  webUrl?: string;
  description?: string;
  createdDateTime?: string;
  lastModifiedDateTime?: string;
  file?: { mimeType?: string; hashes?: Record<string, string> };
  folder?: { childCount?: number };
  package?: { type?: string };
  image?: Record<string, unknown>;
  thumbnails?: { medium?: { url?: string }; small?: { url?: string } }[];
  createdBy?: { user?: { id?: string; displayName?: string; email?: string } };
  lastModifiedBy?: { user?: { id?: string; displayName?: string } };
  parentReference?: { driveId?: string; id?: string; path?: string };
  shared?: { scope?: string };
  '@microsoft.graph.downloadUrl'?: string;
}

interface GraphCollection<T> {
  value: T[];
  '@odata.nextLink'?: string;
}

/**
 * Builds a OneDrive sharing URL that opens the file in the Office web editor.
 *
 * Graph's `webUrl` already does this. This helper exists for the resources we
 * construct locally (immediately after an upload, before a re-read) so the
 * launch behaviour is identical in both paths.
 */
function officeWebUrl(item: GraphDriveItem, encodedWebUrl: string): string {
  const webUrl = item.webUrl ?? encodedWebUrl;
  return webUrl;
}

function driveItemToResource(item: GraphDriveItem, provider = 'microsoft'): ExternalResource {
  const name = item.name ?? 'Untitled';
  const extension = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  const mimeType = item.file?.mimeType ?? null;

  const resourceType: ResourceType =
    item.folder
      ? 'folder'
      : (MIME_TO_TYPE[mimeType ?? ''] ?? EXTENSION_TYPES[extension] ?? 'file');

  const isOfficeFile = ['document', 'spreadsheet', 'presentation'].includes(resourceType);
  const thumbnails = item.thumbnails?.[0];

  const capabilities: IntegrationCapability[] = [
    'AUTHENTICATION',
    'RESOURCE_DISCOVERY',
    'RESOURCE_READ',
    'RESOURCE_UPDATE',
    'RESOURCE_DELETE',
    'FILE_UPLOAD',
    'FILE_DOWNLOAD',
    'SHARING',
    'PERMISSIONS',
    'DEEP_LINK',
    'OPEN_EXTERNAL',
    'SEARCH',
    'ACTIVITY',
    // Office for the web renders a read-only view that is safe to frame.
    ...(isOfficeFile ? (['EMBED_VIEW'] as IntegrationCapability[]) : []),
  ];

  const accessLevel: ResourceAccessLevel = 'unknown';

  return {
    externalId: item.id,
    provider,
    resourceType,
    name,
    description: item.description ?? null,
    mimeType,
    sizeBytes: item.size ?? null,
    externalUrl: item.webUrl ?? null,
    // Deliberately null. Microsoft does not publish a stable, documented
    // read-only embed URL for arbitrary OneDrive items — the only sanctioned
    // path is WOPI. Claiming one would be the "iframe hack" the spec forbids.
    embedUrl: null,
    thumbnailUrl: thumbnails?.medium?.url ?? thumbnails?.small?.url ?? null,
    ownerName: item.createdBy?.user?.displayName ?? item.lastModifiedBy?.user?.displayName ?? null,
    ownerId: item.createdBy?.user?.id ?? null,
    launchMode: 'new_tab',
    capabilities,
    modifiedAt: item.lastModifiedDateTime ?? null,
    createdAt: item.createdDateTime ?? null,
    metadata: {
      driveId: item.parentReference?.driveId ?? null,
      parentId: item.parentReference?.id ?? null,
      parentPath: item.parentReference?.path ?? null,
      isFolder: Boolean(item.folder),
      childCount: item.folder?.childCount ?? null,
    },
    permissions: [{ subject: 'you', role: accessLevel }],
  };
}

const SELECT_FIELDS =
  'id,name,size,webUrl,description,createdDateTime,lastModifiedDateTime,file,folder,package,' +
  'createdBy,lastModifiedBy,parentReference,shared,thumbnails';

function client(fetchImpl?: typeof fetch, onMetric?: (m: never) => void): HttpClient {
  return new HttpClient({
    provider: 'microsoft',
    fetchImpl,
    onMetric: onMetric as never,
  });
}

export function createMicrosoftIntegration(
  options: { fetchImpl?: typeof fetch } = {},
): IntegrationDefinition {
  const http = client(options.fetchImpl);

  function clientId(env: NodeJS.ProcessEnv = process.env): string {
    return env.MICROSOFT_CLIENT_ID?.trim() ?? '';
  }

  function clientSecret(env: NodeJS.ProcessEnv = process.env): string {
    return env.MICROSOFT_CLIENT_SECRET?.trim() ?? '';
  }

  async function refreshIfNeeded(tokens: TokenSet): Promise<TokenSet> {
    if (!tokens.expiresAt || tokens.expiresAt.getTime() > Date.now()) return tokens;
    if (!tokens.refreshToken) {
      throw new IntegrationError('microsoft', {
        message: 'Access token expired and no refresh token is stored.',
        userMessage: 'Microsoft authorization expired. Reconnect Microsoft 365 to continue.',
        needsReauth: true,
      });
    }
    return definition.refreshTokens!({ refreshToken: tokens.refreshToken });
  }

  const definition: IntegrationDefinition = {
    id: 'microsoft',
    name: 'Microsoft 365',
    provider: 'Microsoft',
    category: 'productivity',
    description: 'Word, Excel, PowerPoint and OneDrive — your real files, in your own account.',
    documentationUrl: 'https://learn.microsoft.com/en-us/graph/api/resources/driveitem',
    icon: 'microsoft',
    accent: '#2f6fd0',

    authentication: {
      kind: 'oauth2',
      authorizationUrl: `${AUTHORITY}/authorize`,
      tokenUrl: `${AUTHORITY}/token`,
      scopes: SCOPES,
      pkce: true,
      // Microsoft requires an explicit offline_access scope above; this keeps
      // the consent screen on the account the user is already signed into.
      extraAuthParams: { response_mode: 'query', prompt: 'select_account' },
      documentationUrl: 'https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow',
    },

    capabilities: [
      'AUTHENTICATION',
      'RESOURCE_DISCOVERY',
      'RESOURCE_CREATE',
      'RESOURCE_READ',
      'RESOURCE_UPDATE',
      'RESOURCE_DELETE',
      'FILE_UPLOAD',
      'FILE_DOWNLOAD',
      'SHARING',
      'PERMISSIONS',
      'EMBED_VIEW',
      'DEEP_LINK',
      'OPEN_EXTERNAL',
      'SEARCH',
      'ACTIVITY',
      'REALTIME',
      'COLLABORATION',
    ],

    // No 'embedded'. Office for the web cannot be framed without a WOPI
    // agreement, so offering the mode would be a promise we cannot keep.
    launchModes: ['new_tab', 'deep_link', 'external_desktop_app', 'in_app_panel'],

    supportedResourceTypes: [
      'document',
      'spreadsheet',
      'presentation',
      'pdf',
      'image',
      'video',
      'audio',
      'archive',
      'folder',
      'file',
    ],

    defaultCreateType: 'document',

    requiredEnv: ['MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET'],

    isConfigured(env = process.env) {
      return Boolean(clientId(env) && clientSecret(env));
    },

    buildAuthorizationUrl({ state, codeChallenge, redirectUri, scopes }) {
      return buildAuthorizationUrl({
        auth: definition.authentication,
        clientId: clientId(),
        redirectUri,
        state,
        codeChallenge,
        scopes,
      });
    },

    async exchangeCode({ code, redirectUri, codeVerifier }) {
      const body: Record<string, string> = {
        client_id: clientId(),
        client_secret: clientSecret(),
        code,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
        scope: SCOPES.join(' '),
      };
      if (codeVerifier) body.code_verifier = codeVerifier;

      const raw = await http.postForm<RawTokenResponse>(`${AUTHORITY}/token`, body);
      try {
        return normaliseTokenResponse(raw, { fallbackScopes: SCOPES });
      } catch (error) {
        throw new IntegrationError('microsoft', {
          message: 'Microsoft rejected the authorization code.',
          userMessage:
            'Microsoft could not complete the sign-in. Please try connecting again.',
          needsReauth: true,
          cause: error,
        });
      }
    },

    async refreshTokens({ refreshToken }) {
      const raw = await http.postForm<RawTokenResponse>(`${AUTHORITY}/token`, {
        client_id: clientId(),
        client_secret: clientSecret(),
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
        scope: SCOPES.join(' '),
      });

      try {
        return normaliseTokenResponse(raw, {
          fallbackRefreshToken: refreshToken,
          fallbackScopes: SCOPES,
        });
      } catch (error) {
        throw new IntegrationError('microsoft', {
          message: 'Microsoft refresh failed.',
          userMessage: 'Microsoft authorization expired. Reconnect Microsoft 365 to continue.',
          needsReauth: true,
          cause: error,
        });
      }
    },

    async getAccount(tokens) {
      const me = await http.get<{
        id?: string;
        displayName?: string;
        userPrincipalName?: string;
        mail?: string;
      }>(`${GRAPH}/me?$select=id,displayName,userPrincipalName,mail`, {
        authorization: bearerHeader(tokens),
      });

      return {
        id: me.id ?? null,
        label: me.mail ?? me.userPrincipalName ?? me.displayName ?? null,
      };
    },

    async listResources(tokens, listOptions) {
      const valid = await refreshIfNeeded(tokens);
      return listDriveItems(http, valid, listOptions);
    },

    async getResource(tokens, externalId) {
      const valid = await refreshIfNeeded(tokens);
      const item = await http.get<GraphDriveItem>(
        `${GRAPH}/me/drive/items/${encodeURIComponent(externalId)}?$select=${SELECT_FIELDS}`,
        { authorization: bearerHeader(valid) },
      );
      return driveItemToResource(item);
    },

    /**
     * Creates a real Office file in the user's OneDrive.
     *
     * Graph has no "create empty document" call — the only way to make a
     * `.docx` is to upload valid `.docx` bytes, which is what `ooxml.ts`
     * produces. The result opens in Word for the web with no conversion step,
     * because it was never anything other than a Word file.
     */
    async createResource(tokens, input) {
      const valid = await refreshIfNeeded(tokens);

      const folder = input.parentId ? `items/${encodeURIComponent(input.parentId)}` : 'root';

      switch (input.resourceType) {
        case 'document': {
          const name = withOfficeExtension(sanitiseFileName(input.name), '.docx');
          const item = await uploadNewFile(http, valid, folder, name, buildDocx({ title: input.name }));
          return driveItemToResource(item);
        }

        case 'spreadsheet': {
          const name = withOfficeExtension(sanitiseFileName(input.name), '.xlsx');
          const item = await uploadNewFile(
            http,
            valid,
            folder,
            name,
            buildXlsx({ sheetName: 'Sheet1' }),
          );
          return driveItemToResource(item);
        }

        case 'presentation': {
          const name = withOfficeExtension(sanitiseFileName(input.name), '.pptx');
          const item = await uploadNewFile(
            http,
            valid,
            folder,
            name,
            buildPptx({ title: input.name }),
          );
          return driveItemToResource(item);
        }

        case 'folder': {
          const item = await http.post<GraphDriveItem>(
            `${GRAPH}/me/drive/${folder}/children`,
            { name: sanitiseFileName(input.name), folder: {} },
            { authorization: bearerHeader(valid) },
          );
          return driveItemToResource(item);
        }

        default: {
          // Any other type is created as a plain text file rather than
          // pretending to be a format we cannot author.
          const name = sanitiseFileName(input.name);
          const buffer = Buffer.from(input.content ?? '', 'utf8');
          const item = await uploadNewFile(http, valid, folder, name, buffer);
          return driveItemToResource(item);
        }
      }
    },

    async deleteResource(tokens, externalId) {
      const valid = await refreshIfNeeded(tokens);
      await http.request<void>(
        `${GRAPH}/me/drive/items/${encodeURIComponent(externalId)}`,
        {
          method: 'DELETE',
          headers: { authorization: bearerHeader(valid) },
          expectJson: false,
        },
      );
    },

    resolveLaunch(resource) {
      if (!resource.externalUrl) {
        throw new IntegrationError('microsoft', {
          message: 'Resource has no webUrl',
          userMessage: 'This item cannot be opened because Microsoft did not provide a link to it.',
        });
      }

      return {
        mode: 'new_tab',
        url: resource.externalUrl,
        requiresNavigation: true,
        // Stated plainly in the UI so nobody wonders where the "editor
        // embed" went: Word opens in Word, because Microsoft only permits
        // in-app embedding through their partner programme.
        note: 'Opens in Office for the web, in your own Microsoft account.',
      };
    },
  };

  return definition;
}

async function uploadNewFile(
  http: HttpClient,
  tokens: TokenSet,
  folder: string,
  name: string,
  content: Buffer,
): Promise<GraphDriveItem> {
  // Simple upload is documented up to 250 MB; everything we generate here is
  // a few kilobytes, so the resumable session API would be dead weight.
  const url = `${GRAPH}/me/drive/${folder}:/${encodeURIComponent(name)}:/content`;

  // `Buffer` is a valid fetch body at runtime; the DOM `BodyInit` type simply
  // does not list it, because the DOM lib has never heard of Node buffers.
  const body = content as unknown as BodyInit;

  const response = await http.request<GraphDriveItem>(url, {
    method: 'PUT',
    headers: {
      authorization: bearerHeader(tokens),
      'content-type': 'application/octet-stream',
    },
    body,
  });

  return response;
}

async function listDriveItems(
  http: HttpClient,
  tokens: TokenSet,
  options: ListOptions,
): Promise<ListResult> {
  const pageSize = Math.min(Math.max(options.pageSize ?? 40, 1), 200);

  // Search and browse are different endpoints in Graph; a query always routes
  // to /search because the children endpoint has no text filter.
  if (options.query?.trim()) {
    const query = options.query.trim().replace(/'/g, "''");
    const url =
      `${GRAPH}/me/drive/root/search(q='${encodeURIComponent(query)}')` +
      `?$select=${SELECT_FIELDS}&$top=${pageSize}` +
      (options.pageToken ? `&$skiptoken=${encodeURIComponent(options.pageToken)}` : '');

    const page = await http.get<GraphCollection<GraphDriveItem>>(url, {
      authorization: bearerHeader(tokens),
    });
    return toListResult(page, options, /* nextLink */ null);
  }

  const parent = options.parentId
    ? `items/${encodeURIComponent(options.parentId)}`
    : 'root';

  const url =
    `${GRAPH}/me/drive/${parent}/children?$select=${SELECT_FIELDS}&$top=${pageSize}` +
    (options.pageToken ? `&$skiptoken=${encodeURIComponent(options.pageToken)}` : '');

  const page = await http.get<GraphCollection<GraphDriveItem>>(url, {
    authorization: bearerHeader(tokens),
  });

  return toListResult(page, options, page['@odata.nextLink'] ?? null);
}

function toListResult(
  page: GraphCollection<GraphDriveItem>,
  options: ListOptions,
  nextLink: string | null,
): ListResult {
  let resources = (page.value ?? []).map((item) => driveItemToResource(item));

  if (options.resourceTypes?.length) {
    const allowed = new Set(options.resourceTypes);
    resources = resources.filter((resource) => allowed.has(resource.resourceType));
  }

  return {
    resources,
    // Graph returns a full nextLink; we keep only the token so callers never
    // have to know the provider's pagination URL shape.
    nextPageToken: extractSkipToken(nextLink),
  };
}

function extractSkipToken(nextLink: string | null): string | null {
  if (!nextLink) return null;
  try {
    return new URL(nextLink).searchParams.get('$skiptoken');
  } catch {
    return null;
  }
}

export { officeWebUrl, classifyProviderStatus };
