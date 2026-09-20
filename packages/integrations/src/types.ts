import type { IntegrationCapability, LaunchMode, ResourceType } from './capabilities.js';

/**
 * The provider-agnostic integration contract (§4, §54).
 *
 * Everything the Playground knows about a third-party product is expressed
 * here. The canvas, the marketplace and the activity system all talk to
 * `IntegrationDefinition` and never to a vendor SDK — so adding a provider is
 * adding one module, not editing the canvas.
 *
 * The shape is deliberately data-first: `capabilities`, `launchModes` and
 * `supportedResourceTypes` are declarative, and the behaviour lives in
 * functions that receive a live `IntegrationContext`. That split is what lets
 * the marketplace render an honest card — including a greyed-out row for a
 * capability the vendor does not permit — without calling the provider.
 */

// ---------------------------------------------------------------------------
// Provider identity
// ---------------------------------------------------------------------------

export const INTEGRATION_CATEGORIES = [
  'productivity',
  'design',
  'engineering',
  'communication',
  'project_management',
  'storage',
] as const;

export type IntegrationCategory = (typeof INTEGRATION_CATEGORIES)[number];

export const INTEGRATION_CATEGORY_LABELS: Record<IntegrationCategory, string> = {
  productivity: 'Productivity',
  design: 'Design',
  engineering: 'Engineering',
  communication: 'Communication',
  project_management: 'Project management',
  storage: 'Storage',
};

/** OAuth grant the provider uses. `pat` == a user-supplied personal token. */
export type AuthKind = 'oauth2' | 'oauth2_pkce' | 'personal_access_token';

export interface AuthConfiguration {
  kind: AuthKind;
  /** Where the user is sent to approve access. */
  authorizationUrl?: string;
  /** Server-side code-for-token exchange. */
  tokenUrl?: string;
  /** Where to send the user to revoke our access, if the provider offers it. */
  revocationUrl?: string;
  /**
   * Scopes we request. Kept to the minimum each feature needs (§30) — a
   * provider that offers a read-only discovery scope gets that, not `drive`.
   */
  scopes: readonly string[];
  /** Scopes that require the provider's review before they work in production. */
  restrictedScopes?: readonly string[];
  /** True when the provider requires PKCE (Google, Microsoft both support it). */
  pkce: boolean;
  /**
   * Parameters that must be added to the authorization request for this
   * provider (Google's `access_type=offline`, Microsoft's `response_mode`).
   */
  extraAuthParams?: Record<string, string>;
  /** Docs link surfaced in the UI so an admin can see what we ask for. */
  documentationUrl?: string;
}

// ---------------------------------------------------------------------------
// Connection state
// ---------------------------------------------------------------------------

/**
 * Connection states (§35).
 *
 * `NEEDS_REAUTH` is deliberately distinct from `DISCONNECTED`: the tokens are
 * still stored, the user simply has to re-consent, and the card should say
 * "Reconnect" rather than "Connect".
 *
 * Spelled to match the database enum exactly. An earlier lowercase copy meant
 * every read needed a cast, and a cast on a string union is a mapping bug
 * waiting to happen — one vocabulary is worth more than a convention.
 */
export const CONNECTION_STATES = [
  'CONNECTED',
  'SYNCING',
  'NEEDS_REAUTH',
  'UNAVAILABLE',
  'DISCONNECTED',
  'REVOKED',
] as const;

export type ConnectionState = (typeof CONNECTION_STATES)[number];

export interface IntegrationConnection {
  id: string;
  provider: string;
  userId: string;
  workspaceId: string;
  state: ConnectionState;
  scopes: string[];
  /** Provider-side account label, e.g. the email that authorized. */
  accountLabel: string | null;
  accountId: string | null;
  expiresAt: Date | null;
  lastSyncAt: Date | null;
  /** Populated when `state` is `needs_reauth` or `unavailable`. */
  lastError: string | null;
  metadata: Record<string, unknown>;
}

/** Tokens as handed to a provider call. Never logged, never serialised. */
export interface TokenSet {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  scopes: string[];
  tokenType: string;
}

// ---------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------

/**
 * A normalised view of something that lives in a provider (§24).
 *
 * This is the bridge: the canvas stores `externalId` + `provider`, and
 * everything else is a cached snapshot that can be refreshed or dropped.
 */
export interface ExternalResource {
  /** Provider-native id. Stable, and the only field we index on. */
  externalId: string;
  provider: string;
  resourceType: ResourceType;
  name: string;
  description: string | null;
  /** Provider MIME type, when it has one. */
  mimeType: string | null;
  sizeBytes: number | null;
  /** The URL a user opens to reach the real thing. */
  externalUrl: string | null;
  /** A URL that can be framed, if the provider serves one. */
  embedUrl: string | null;
  thumbnailUrl: string | null;
  ownerName: string | null;
  ownerId: string | null;
  /** Best mode for this specific resource. */
  launchMode: LaunchMode;
  capabilities: IntegrationCapability[];
  /** Provider timestamp for "last modified", ISO-8601. */
  modifiedAt: string | null;
  createdAt: string | null;
  /** Provider-specific extras kept verbatim for the context panel. */
  metadata: Record<string, unknown>;
  /** Effective permission the user holds on the provider side, if known. */
  permissions: ResourcePermission[];
}

export const RESOURCE_ACCESS_LEVELS = [
  'owner',
  'writer',
  'commenter',
  'reader',
  'none',
  'unknown',
] as const;

export type ResourceAccessLevel = (typeof RESOURCE_ACCESS_LEVELS)[number];

export interface ResourcePermission {
  /** Provider user/group id, or an email when that is all we get. */
  subject: string;
  role: ResourceAccessLevel;
  displayName?: string | null;
}

/** What `openResource` decided to do (§6). */
export interface LaunchResult {
  mode: LaunchMode;
  url: string;
  /** True when the target cannot be framed and a new tab is required. */
  requiresNavigation: boolean;
  /** Human-readable note shown next to the action, e.g. a vendor restriction. */
  note?: string;
}

// ---------------------------------------------------------------------------
// Listing / search
// ---------------------------------------------------------------------------

export interface ListOptions {
  /** Opaque cursor from a previous page. */
  pageToken?: string | null;
  pageSize?: number;
  /** Provider folder / drive / project to scope to. */
  parentId?: string | null;
  /** Only these kinds. */
  resourceTypes?: readonly ResourceType[];
  /** Free-text query, when the provider supports server-side search. */
  query?: string;
}

export interface ListResult {
  resources: ExternalResource[];
  nextPageToken: string | null;
}

// ---------------------------------------------------------------------------
// Creation
// ---------------------------------------------------------------------------

export interface CreateResourceInput {
  /** Desired name. Providers may adjust it for uniqueness. */
  name: string;
  resourceType: ResourceType;
  /** Where to put it, when the provider has folders. */
  parentId?: string | null;
  /** Initial content for providers that accept it. */
  content?: string | null;
  mimeType?: string | null;
}

// ---------------------------------------------------------------------------
// Normalised events (§33)
// ---------------------------------------------------------------------------

/**
 * Provider events, flattened to a vocabulary the activity system understands.
 *
 * Only the types a provider can genuinely report are ever produced. There is
 * no `FILE_OPENED` here, for example, because none of our providers expose
 * per-user open events — inventing one would mean fabricating activity (§27).
 */
export const INTEGRATION_EVENT_TYPES = [
  'RESOURCE_CREATED',
  'RESOURCE_UPDATED',
  'RESOURCE_DELETED',
  'RESOURCE_RENAMED',
  'RESOURCE_MOVED',
  'RESOURCE_SHARED',
  'COMMENT_CREATED',
  'COMMENT_RESOLVED',
  'FILE_UPLOADED',
  'PERMISSION_CHANGED',
  'COMMIT_PUSHED',
  'PULL_REQUEST_OPENED',
  'PULL_REQUEST_MERGED',
  'ISSUE_OPENED',
  'ISSUE_CLOSED',
  'TASK_COMPLETED',
  'DOCUMENT_OPENED',
  'RESOURCE_OPENED',
] as const;

export type IntegrationEventType = (typeof INTEGRATION_EVENT_TYPES)[number];

export interface IntegrationEventActor {
  /** Provider user id. */
  externalId: string | null;
  name: string;
  email: string | null;
  avatarUrl: string | null;
}

export interface IntegrationEvent {
  /** Our event id. */
  id: string;
  provider: string;
  /** Provider's own id for this event — the idempotency key (§32). */
  externalEventId: string | null;
  type: IntegrationEventType;
  actor: IntegrationEventActor | null;
  /** The resource the event concerns. */
  resource: {
    externalId: string;
    name: string | null;
    resourceType: ResourceType;
  } | null;
  occurredAt: string;
  metadata: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// The definition itself
// ---------------------------------------------------------------------------

/**
 * Everything a provider module must supply.
 *
 * Optional members are exactly the capabilities the provider does not
 * universally support — `createResource` is absent for a provider that cannot
 * create, and the registry uses that absence to decide what the UI offers.
 */
export interface IntegrationDefinition {
  id: string;
  name: string;
  /** Vendor name, for grouping and the disclaimer footer. */
  provider: string;
  category: IntegrationCategory;
  /** One sentence for the marketplace card. */
  description: string;
  /** Where a developer goes to configure credentials. */
  documentationUrl: string;
  /** Lucide-style inline SVG path, rendered in the marketplace. */
  icon: string;
  /** Brand colour used for the card accent. */
  accent: string;

  authentication: AuthConfiguration;

  /**
   * Declared capabilities. The marketplace renders unsupported ones as
   * explicitly unavailable rather than hiding them (§49).
   */
  capabilities: readonly IntegrationCapability[];

  launchModes: readonly LaunchMode[];
  supportedResourceTypes: readonly ResourceType[];

  /** Resource type this provider creates by default, if it can create. */
  defaultCreateType?: ResourceType;

  /**
   * True when the provider is configured on this deployment — i.e. its client
   * id and secret are present. An unconfigured provider still appears in the
   * marketplace, marked "Not configured", so an admin knows what to add.
   */
  isConfigured(env?: NodeJS.ProcessEnv): boolean;

  /** Environment keys this provider needs, for the health screen. */
  requiredEnv: readonly string[];

  // --- OAuth -------------------------------------------------------------

  /** Builds the consent URL. Pure — no network call. */
  buildAuthorizationUrl(params: {
    state: string;
    codeChallenge: string | null;
    redirectUri: string;
    scopes: readonly string[];
  }): string;

  /** Exchanges an authorization code for tokens. */
  exchangeCode(params: {
    code: string;
    redirectUri: string;
    codeVerifier: string | null;
  }): Promise<TokenSet>;

  /** Refreshes an access token. Absent for PAT-style providers. */
  refreshTokens?(params: { refreshToken: string }): Promise<TokenSet>;

  /** Revokes our access at the provider. Best-effort. */
  revoke?(params: { tokens: TokenSet }): Promise<void>;

  /** Identifies the authorizing account, for the connection card. */
  getAccount(tokens: TokenSet): Promise<{ id: string | null; label: string | null }>;

  // --- Resources ---------------------------------------------------------

  listResources(tokens: TokenSet, options: ListOptions): Promise<ListResult>;

  getResource?(tokens: TokenSet, externalId: string): Promise<ExternalResource>;

  createResource?(tokens: TokenSet, input: CreateResourceInput): Promise<ExternalResource>;

  deleteResource?(tokens: TokenSet, externalId: string): Promise<void>;

  /** Resolves how to open a resource. Pure — no network call. */
  resolveLaunch(resource: ExternalResource): LaunchResult;

  // --- Webhooks (§32) ----------------------------------------------------

  /** Verifies a webhook payload's authenticity. Never trust unverified input. */
  verifyWebhook?(params: {
    headers: Record<string, string | undefined>;
    rawBody: string;
    secret: string;
  }): boolean;

  /** Turns a verified provider payload into normalised events. */
  normalizeWebhook?(params: {
    headers: Record<string, string | undefined>;
    rawBody: string;
  }): IntegrationEvent[];
}

// ---------------------------------------------------------------------------
// Runtime context handed to provider calls
// ---------------------------------------------------------------------------

export interface IntegrationContext {
  connection: IntegrationConnection;
  tokens: TokenSet;
  /** Base URL of this deployment, for building redirect URIs. */
  appUrl: string;
}

// ---------------------------------------------------------------------------
// Errors (§55)
// ---------------------------------------------------------------------------

/**
 * A provider failure that carries a message worth showing a human.
 *
 * `userMessage` is what the UI renders — "Microsoft authorization expired.
 * Reconnect Microsoft 365 to continue." — never a raw status code.
 */
export class IntegrationError extends Error {
  readonly provider: string;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly needsReauth: boolean;
  readonly status: number | null;

  constructor(
    provider: string,
    options: {
      message: string;
      userMessage?: string;
      retryable?: boolean;
      needsReauth?: boolean;
      status?: number | null;
      cause?: unknown;
    },
  ) {
    super(options.message, { cause: options.cause });
    this.name = 'IntegrationError';
    this.provider = provider;
    this.userMessage = options.userMessage ?? options.message;
    this.retryable = options.retryable ?? false;
    this.needsReauth = options.needsReauth ?? false;
    this.status = options.status ?? null;
  }
}

/** Maps an HTTP status from a provider to a decision about what to do next. */
export function classifyProviderStatus(provider: string, status: number): IntegrationError {
  if (status === 401) {
    return new IntegrationError(provider, {
      message: `Provider returned 401`,
      userMessage: 'This connection needs to be authorized again.',
      needsReauth: true,
      status,
    });
  }

  if (status === 403) {
    return new IntegrationError(provider, {
      message: `Provider returned 403`,
      userMessage: "You don't have permission to do that in this account.",
      status,
    });
  }

  if (status === 404) {
    return new IntegrationError(provider, {
      message: `Provider returned 404`,
      userMessage: 'That item no longer exists, or you no longer have access to it.',
      status,
    });
  }

  if (status === 429) {
    return new IntegrationError(provider, {
      message: `Provider returned 429`,
      userMessage: 'The provider is rate limiting us. Trying again shortly.',
      retryable: true,
      status,
    });
  }

  if (status >= 500) {
    return new IntegrationError(provider, {
      message: `Provider returned ${status}`,
      userMessage: 'The provider is having trouble right now. Try again in a moment.',
      retryable: true,
      status,
    });
  }

  return new IntegrationError(provider, {
    message: `Provider returned ${status}`,
    userMessage: 'That request could not be completed with this provider.',
    status,
  });
}
