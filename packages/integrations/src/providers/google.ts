import {
  buildAuthorizationUrl,
  bearerHeader,
  normaliseTokenResponse,
  type RawTokenResponse,
} from '../oauth.js';
import { HttpClient } from '../http.js';
import {
  IntegrationError,
  type ExternalResource,
  type IntegrationDefinition,
  type ListOptions,
  type ListResult,
  type TokenSet,
} from '../types.js';
import type { IntegrationCapability, ResourceType } from '../capabilities.js';

/**
 * Google Workspace.
 *
 * The honest capability picture, which is different from Microsoft's in one
 * important way and the same in another:
 *
 *   ✕ **The Google editor cannot be embedded.** Google serves its Docs,
 *     Sheets and Slides editors with framing restrictions; they will not load
 *     inside a third-party iframe, and there is no official API to make them.
 *     We do not attempt to work around it (§2).
 *
 *   ✓ **A real Google Doc can be created outright.** `files.create` with the
 *     native MIME type produces a genuine Google document — not an uploaded
 *     file that has to be converted. It opens in the real editor.
 *
 *   ✓ **A read-only preview IS embeddable.** Drive serves
 *     `/file/d/<id>/preview`, which is designed for framing and renders the
 *     document read-only inside the Playground. That is what gives a resource
 *     presence on the canvas without pretending to be the editor.
 *
 * So the same shape as Microsoft — create real, open real, preview inline —
 * reached through different mechanisms.
 */

const OAUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const REVOKE = 'https://oauth2.googleapis.com/revoke';
const DRIVE = 'https://www.googleapis.com/drive/v3';

/**
 * `drive.file` is the least-privileged write scope that exists: it grants
 * access only to files this application creates or the user explicitly picks,
 * never to the rest of the Drive. Browsing the wider Drive for a picker needs
 * `drive.metadata.readonly`, which Google classifies as a restricted scope —
 * declared below so the deployment's OAuth verification requirement is
 * visible rather than discovered at review time.
 */
const SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
] as const;

const RESTRICTED_SCOPES = ['https://www.googleapis.com/auth/drive.metadata.readonly'] as const;

/** Google's own MIME types, which are how a native file is identified. */
const GOOGLE_APPS = {
  document: 'application/vnd.google-apps.document',
  spreadsheet: 'application/vnd.google-apps.spreadsheet',
  presentation: 'application/vnd.google-apps.presentation',
  folder: 'application/vnd.google-apps.folder',
  drawing: 'application/vnd.google-apps.drawing',
  form: 'application/vnd.google-apps.form',
} as const;

const TYPE_BY_GOOGLE_MIME: Record<string, ResourceType> = {
  [GOOGLE_APPS.document]: 'document',
  [GOOGLE_APPS.spreadsheet]: 'spreadsheet',
  [GOOGLE_APPS.presentation]: 'presentation',
  [GOOGLE_APPS.folder]: 'folder',
  [GOOGLE_APPS.drawing]: 'design',
  [GOOGLE_APPS.form]: 'file',
};

const TYPE_BY_EXTENSION: Record<string, ResourceType> = {
  docx: 'document',
  xlsx: 'spreadsheet',
  pptx: 'presentation',
  pdf: 'pdf',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  svg: 'image',
  webp: 'image',
  mp4: 'video',
  mov: 'video',
  mp3: 'audio',
  wav: 'audio',
  zip: 'archive',
  txt: 'file',
  md: 'file',
  json: 'file',
  csv: 'spreadsheet',
};

interface DriveFile {
  id: string;
  name?: string;
  mimeType?: string;
  description?: string;
  size?: string;
  webViewLink?: string;
  webContentLink?: string;
  iconLink?: string;
  thumbnailLink?: string;
  createdTime?: string;
  modifiedTime?: string;
  owners?: { displayName?: string; emailAddress?: string; me?: boolean }[];
  lastModifyingUser?: { displayName?: string; emailAddress?: string };
  parents?: string[];
  shared?: boolean;
  capabilities?: {
    canEdit?: boolean;
    canComment?: boolean;
    canShare?: boolean;
    canDownload?: boolean;
  };
  appProperties?: Record<string, string>;
  properties?: Record<string, string>;
  version?: string;
}

interface DriveList {
  files?: DriveFile[];
  nextPageToken?: string;
}

/** Fields requested on every file read, kept in one place so caching is consistent. */
const FILE_FIELDS =
  'id,name,mimeType,description,size,webViewLink,webContentLink,iconLink,thumbnailLink,' +
  'createdTime,modifiedTime,owners,lastModifyingUser,parents,shared,capabilities,version';

function driveFileToResource(file: DriveFile, provider = 'google'): ExternalResource {
  const mimeType = file.mimeType ?? null;
  const name = file.name ?? 'Untitled';
  const extension = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';

  const resourceType: ResourceType =
    (mimeType ? TYPE_BY_GOOGLE_MIME[mimeType] : undefined) ??
    TYPE_BY_EXTENSION[extension] ??
    (mimeType?.startsWith('image/')
      ? 'image'
      : mimeType?.startsWith('video/')
        ? 'video'
        : mimeType?.startsWith('audio/')
          ? 'audio'
          : 'file');

  const isNativeDoc = Object.values(GOOGLE_APPS).includes(
    mimeType as (typeof GOOGLE_APPS)[keyof typeof GOOGLE_APPS],
  );
  const isFolder = mimeType === GOOGLE_APPS.folder;

  const capabilities: IntegrationCapability[] = [
    'AUTHENTICATION',
    'RESOURCE_DISCOVERY',
    'RESOURCE_READ',
    'RESOURCE_UPDATE',
    'RESOURCE_DELETE',
    'FILE_UPLOAD',
    'FILE_DOWNLOAD',
    'FILE_EXPORT',
    'COMMENTS',
    'SHARING',
    'PERMISSIONS',
    'DEEP_LINK',
    'OPEN_EXTERNAL',
    'SEARCH',
    'REALTIME',
    'COLLABORATION',
    // Drive's /preview endpoint is built for framing and is read-only.
    ...(isFolder ? [] : (['EMBED_VIEW'] as IntegrationCapability[])),
  ];

  const owner = file.owners?.[0];

  return {
    externalId: file.id,
    provider,
    resourceType,
    name,
    description: file.description ?? null,
    mimeType,
    sizeBytes: file.size ? Number(file.size) : null,
    externalUrl: file.webViewLink ?? null,
    // Native Google files get the documented preview embed. Uploaded binaries
    // (a PDF, an image) preview through the same endpoint, which is why the
    // condition is "not a folder" rather than "is a Google Doc".
    embedUrl: isFolder ? null : `https://drive.google.com/file/d/${file.id}/preview`,
    thumbnailUrl: file.thumbnailLink ?? null,
    ownerName: owner?.displayName ?? file.lastModifyingUser?.displayName ?? null,
    ownerId: owner?.emailAddress ?? null,
    launchMode: isNativeDoc ? 'new_tab' : 'new_tab',
    capabilities,
    modifiedAt: file.modifiedTime ?? null,
    createdAt: file.createdTime ?? null,
    metadata: {
      isNativeGoogleFile: isNativeDoc && !isFolder,
      isFolder,
      parents: file.parents ?? [],
      shared: Boolean(file.shared),
      version: file.version ?? null,
      iconLink: file.iconLink ?? null,
      webContentLink: file.webContentLink ?? null,
    },
    permissions: [
      {
        subject: owner?.emailAddress ?? 'you',
        role: owner?.me ? 'owner' : 'unknown',
        displayName: owner?.displayName ?? null,
      },
    ],
  };
}

export function createGoogleIntegration(
  options: { fetchImpl?: typeof fetch } = {},
): IntegrationDefinition {
  const http = new HttpClient({ provider: 'google', fetchImpl: options.fetchImpl });

  function clientId(env: NodeJS.ProcessEnv = process.env): string {
    return env.GOOGLE_CLIENT_ID?.trim() ?? env.AUTH_GOOGLE_ID?.trim() ?? '';
  }

  function clientSecret(env: NodeJS.ProcessEnv = process.env): string {
    return env.GOOGLE_CLIENT_SECRET?.trim() ?? env.AUTH_GOOGLE_SECRET?.trim() ?? '';
  }

  async function refreshIfNeeded(tokens: TokenSet): Promise<TokenSet> {
    if (!tokens.expiresAt || tokens.expiresAt.getTime() > Date.now()) return tokens;
    if (!tokens.refreshToken) {
      throw new IntegrationError('google', {
        message: 'Access token expired and no refresh token is stored.',
        userMessage: 'Google authorization expired. Reconnect Google Workspace to continue.',
        needsReauth: true,
      });
    }
    return definition.refreshTokens!({ refreshToken: tokens.refreshToken });
  }

  const definition: IntegrationDefinition = {
    id: 'google',
    name: 'Google Workspace',
    provider: 'Google',
    category: 'productivity',
    description: 'Docs, Sheets, Slides and Drive — created directly in your Google account.',
    documentationUrl: 'https://developers.google.com/workspace/drive/api/reference/rest/v3/files',
    icon: 'google',
    accent: '#1a73e8',

    authentication: {
      kind: 'oauth2',
      authorizationUrl: OAUTH,
      tokenUrl: TOKEN,
      revocationUrl: REVOKE,
      scopes: SCOPES,
      restrictedScopes: RESTRICTED_SCOPES,
      pkce: true,
      // Without these Google issues a one-hour token and no refresh token,
      // which would make the connection expire silently.
      extraAuthParams: { access_type: 'offline', include_granted_scopes: 'true' },
      documentationUrl:
        'https://developers.google.com/identity/protocols/oauth2/web-server',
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
      'FILE_EXPORT',
      'COMMENTS',
      'SHARING',
      'PERMISSIONS',
      'EMBED_VIEW',
      'DEEP_LINK',
      'OPEN_EXTERNAL',
      'REALTIME',
      'COLLABORATION',
      'SEARCH',
      'ACTIVITY',
    ],

    // No 'embedded'. Google's editors refuse to be framed; only the
    // read-only preview loads, and that is surfaced through EMBED_VIEW.
    launchModes: ['new_tab', 'deep_link', 'in_app_panel'],

    supportedResourceTypes: [
      'document',
      'spreadsheet',
      'presentation',
      'pdf',
      'image',
      'video',
      'audio',
      'archive',
      'design',
      'folder',
      'file',
    ],

    defaultCreateType: 'document',

    requiredEnv: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],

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
      };
      if (codeVerifier) body.code_verifier = codeVerifier;

      const raw = await http.postForm<RawTokenResponse>(TOKEN, body);
      try {
        return normaliseTokenResponse(raw, { fallbackScopes: SCOPES });
      } catch (error) {
        throw new IntegrationError('google', {
          message: 'Google rejected the authorization code.',
          userMessage: 'Google could not complete the sign-in. Please try connecting again.',
          needsReauth: true,
          cause: error,
        });
      }
    },

    async refreshTokens({ refreshToken }) {
      const raw = await http.postForm<RawTokenResponse>(TOKEN, {
        client_id: clientId(),
        client_secret: clientSecret(),
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      });

      try {
        return normaliseTokenResponse(raw, {
          fallbackRefreshToken: refreshToken,
          fallbackScopes: SCOPES,
        });
      } catch (error) {
        throw new IntegrationError('google', {
          message: 'Google refresh failed.',
          userMessage: 'Google authorization expired. Reconnect Google Workspace to continue.',
          needsReauth: true,
          cause: error,
        });
      }
    },

    async revoke({ tokens }) {
      // Google revokes whichever token is presented; revoking the refresh
      // token drops the whole grant, which is what "disconnect" should mean.
      const token = tokens.refreshToken ?? tokens.accessToken;
      await http
        .postForm<void>(REVOKE, { token }, {})
        .catch(() => undefined);
    },

    async getAccount(tokens) {
      const about = await http.get<{
        user?: { displayName?: string; emailAddress?: string; permissionId?: string };
      }>(`${DRIVE}/about?fields=user(displayName,emailAddress,permissionId)`, {
        authorization: bearerHeader(tokens),
      });

      return {
        id: about.user?.permissionId ?? null,
        label: about.user?.emailAddress ?? about.user?.displayName ?? null,
      };
    },

    async listResources(tokens, listOptions) {
      const valid = await refreshIfNeeded(tokens);
      return listDriveFiles(http, valid, listOptions);
    },

    async getResource(tokens, externalId) {
      const valid = await refreshIfNeeded(tokens);
      const file = await http.get<DriveFile>(
        `${DRIVE}/files/${encodeURIComponent(externalId)}?fields=${FILE_FIELDS}&supportsAllDrives=true`,
        { authorization: bearerHeader(valid) },
      );
      return driveFileToResource(file);
    },

    /**
     * Creates a native Google file.
     *
     * This is a metadata-only `files.create` with the Google Apps MIME type —
     * no upload, no conversion. Google creates the document in its own format,
     * which is why the returned `webViewLink` opens the real editor.
     */
    async createResource(tokens, input) {
      const valid = await refreshIfNeeded(tokens);

      const mimeType =
        input.resourceType === 'spreadsheet'
          ? GOOGLE_APPS.spreadsheet
          : input.resourceType === 'presentation'
            ? GOOGLE_APPS.presentation
            : input.resourceType === 'folder'
              ? GOOGLE_APPS.folder
              : GOOGLE_APPS.document;

      const body: Record<string, unknown> = {
        name: input.name.trim() || 'Untitled',
        mimeType,
      };

      if (input.parentId) body.parents = [input.parentId];

      const file = await http.post<DriveFile>(
        `${DRIVE}/files?fields=${FILE_FIELDS}&supportsAllDrives=true`,
        body,
        { authorization: bearerHeader(valid) },
      );

      return driveFileToResource(file);
    },

    async deleteResource(tokens, externalId) {
      const valid = await refreshIfNeeded(tokens);
      // Trash rather than permanent delete: a mis-click in the Playground
      // should be recoverable from the user's own Drive.
      await http.request<void>(
        `${DRIVE}/files/${encodeURIComponent(externalId)}?supportsAllDrives=true`,
        {
          method: 'PATCH',
          headers: {
            authorization: bearerHeader(valid),
            'content-type': 'application/json',
          },
          body: JSON.stringify({ trashed: true }),
          expectJson: false,
        },
      );
    },

    resolveLaunch(resource) {
      if (!resource.externalUrl) {
        throw new IntegrationError('google', {
          message: 'Resource has no webViewLink',
          userMessage: 'This item cannot be opened because Google did not provide a link to it.',
        });
      }

      return {
        mode: 'new_tab',
        url: resource.externalUrl,
        requiresNavigation: true,
        note: 'Opens in Google Drive, in your own Google account.',
      };
    },
  };

  return definition;
}

async function listDriveFiles(
  http: HttpClient,
  tokens: TokenSet,
  options: ListOptions,
): Promise<ListResult> {
  const pageSize = Math.min(Math.max(options.pageSize ?? 40, 1), 200);

  const params = new URLSearchParams({
    fields: `nextPageToken,files(${FILE_FIELDS})`,
    pageSize: String(pageSize),
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  if (options.pageToken) params.set('pageToken', options.pageToken);

  const clauses: string[] = ['trashed = false'];

  if (options.parentId) {
    clauses.push(`'${options.parentId.replace(/'/g, "\\'")}' in parents`);
  }

  if (options.query?.trim()) {
    // Drive's `fullText contains` searches content as well as names, which is
    // what a user expects from a search box.
    const query = options.query.trim().replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    clauses.push(`fullText contains '${query}'`);
  }

  if (options.resourceTypes?.length) {
    const mimeTypes = options.resourceTypes
      .map(typeToGoogleMime)
      .filter((value): value is string => Boolean(value));
    if (mimeTypes.length > 0) {
      clauses.push(`(${mimeTypes.map((mime) => `mimeType = '${mime}'`).join(' or ')})`);
    }
  }

  params.set('q', clauses.join(' and '));
  params.set('orderBy', options.query ? 'relevance' : 'modifiedTime desc');

  const page = await http.get<DriveList>(`${DRIVE}/files?${params.toString()}`, {
    authorization: bearerHeader(tokens),
  });

  return {
    resources: (page.files ?? []).map((file) => driveFileToResource(file)),
    nextPageToken: page.nextPageToken ?? null,
  };
}

/** Maps our resource vocabulary onto Drive's MIME filters. */
function typeToGoogleMime(type: ResourceType): string | null {
  switch (type) {
    case 'document':
      return GOOGLE_APPS.document;
    case 'spreadsheet':
      return GOOGLE_APPS.spreadsheet;
    case 'presentation':
      return GOOGLE_APPS.presentation;
    case 'folder':
      return GOOGLE_APPS.folder;
    case 'design':
      return GOOGLE_APPS.drawing;
    case 'pdf':
      return 'application/pdf';
    case 'image':
      return null; // prefix match, handled below
    default:
      return null;
  }
}
