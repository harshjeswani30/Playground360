import 'server-only';
import { AppError, createId } from '@playground/shared';
import { supabase, type Db } from '@playground/db';
import {
  assertEncryptionConfigured,
  ensureIntegrationsRegistered,
  IntegrationError,
  isSealedToken,
  openToken,
  requireIntegration,
  sealToken,
  type ConnectionState,
  type IntegrationDefinition,
  type TokenSet,
} from '@playground/integrations';

// The registry is populated here because this module is the single entry point
// every integration code path already imports. Doing it at module scope means
// no route can reach a provider lookup against an empty registry.
ensureIntegrationsRegistered();

/**
 * The connection vault.
 *
 * Everything that touches a stored OAuth token goes through this module, for
 * one reason: a token must never leak into a place it can be read. Concretely,
 * that means
 *
 *   • tokens are sealed with AES-256-GCM before the `insert`/`update` call and
 *     opened only inside `resolveTokens`, immediately before an API call;
 *   • no function here returns a token to a caller that will serialise it —
 *     `listConnections` selects columns explicitly and simply does not ask for
 *     the sealed values (§30: no tokens in frontend logs, analytics or URLs);
 *   • a refresh writes the rotated tokens back in the same call that uses them,
 *     so a crash cannot leave the database holding a spent refresh token.
 *
 * Backed by supabase-js against Supabase Postgres. Timestamps come back from
 * PostgREST as ISO strings, so every read normalises them to `Date` before the
 * value leaves this module.
 */

export interface ConnectionSummary {
  id: string;
  provider: string;
  providerName: string;
  state: ConnectionState;
  accountLabel: string | null;
  scopes: string[];
  expiresAt: Date | null;
  lastSyncAt: Date | null;
  lastError: string | null;
  createdAt: Date;
}

const TABLE = 'integration_connections';

/**
 * Columns safe to send to a browser. Deliberately excludes both token columns —
 * the analogue of the old Prisma `select`, as a PostgREST column list.
 */
const SAFE_COLUMNS =
  'id, provider, state, scopes, accountLabel, expiresAt, lastSyncAt, lastError, createdAt';

/** The shape of a full connection row as supabase-js returns it (loose by design). */
interface ConnectionRow {
  id: string;
  provider: string;
  state: string;
  scopes: string[] | null;
  accountLabel: string | null;
  expiresAt: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  createdAt: string;
  sealedAccessToken: string;
  sealedRefreshToken: string | null;
}

function toDate(value: string | null | undefined): Date | null {
  return value ? new Date(value) : null;
}

/** Maps a safe-column row to the browser-facing summary. */
function rowToSummary(row: ConnectionRow): ConnectionSummary {
  let providerName = row.provider;
  try {
    providerName = requireIntegration(row.provider).name;
  } catch {
    // A provider removed from the registry still lists, so the user can
    // disconnect it rather than being stuck with an orphaned row.
  }

  return {
    id: row.id,
    provider: row.provider,
    providerName,
    state: row.state as ConnectionState,
    accountLabel: row.accountLabel,
    scopes: row.scopes ?? [],
    expiresAt: toDate(row.expiresAt),
    lastSyncAt: toDate(row.lastSyncAt),
    lastError: row.lastError,
    createdAt: new Date(row.createdAt),
  };
}

export function assertVaultConfigured(): void {
  assertEncryptionConfigured();
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export async function listConnections(
  userId: string,
  workspaceId: string,
  options: { db?: Db } = {},
): Promise<ConnectionSummary[]> {
  const db = options.db ?? supabase;

  const { data: rows, error } = await db
    .from(TABLE)
    .select(SAFE_COLUMNS)
    .eq('userId', userId)
    .eq('workspaceId', workspaceId)
    .is('deletedAt', null)
    .order('createdAt', { ascending: true });

  if (error) throw AppError.internal('Failed to list connections', { internal: error.message });

  return ((rows ?? []) as ConnectionRow[]).map(rowToSummary);
}

export async function getConnection(
  userId: string,
  workspaceId: string,
  provider: string,
  options: { db?: Db } = {},
): Promise<ConnectionSummary | null> {
  const db = options.db ?? supabase;

  const { data: row, error } = await db
    .from(TABLE)
    .select(SAFE_COLUMNS)
    .eq('userId', userId)
    .eq('workspaceId', workspaceId)
    .eq('provider', provider)
    .is('deletedAt', null)
    .maybeSingle();

  if (error) throw AppError.internal('Failed to load connection', { internal: error.message });
  if (!row) return null;

  return rowToSummary(row as ConnectionRow);
}

export async function hasConnection(
  userId: string,
  workspaceId: string,
  provider: string,
  options: { db?: Db } = {},
): Promise<boolean> {
  const connection = await getConnection(userId, workspaceId, provider, options);
  return connection?.state === 'CONNECTED' || connection?.state === 'SYNCING';
}

/**
 * Opens the stored tokens for a connection, refreshing them when needed.
 *
 * This is the only function in the codebase that returns a plaintext token,
 * and it is called immediately before a provider request. A refresh result is
 * persisted here rather than by the caller so there is no path where fresh
 * tokens are used but stale ones remain on disk.
 */
export async function resolveTokens(
  userId: string,
  workspaceId: string,
  provider: string,
  options: { db?: Db } = {},
): Promise<{ definition: IntegrationDefinition; tokens: TokenSet; connectionId: string }> {
  const db = options.db ?? supabase;

  let definition: IntegrationDefinition;
  try {
    definition = requireIntegration(provider);
  } catch {
    throw AppError.badRequest('That integration is not available.');
  }

  const { data, error } = await db
    .from(TABLE)
    .select('*')
    .eq('userId', userId)
    .eq('workspaceId', workspaceId)
    .eq('provider', provider)
    .is('deletedAt', null)
    .maybeSingle();

  if (error) throw AppError.internal('Failed to load connection', { internal: error.message });

  const row = data as ConnectionRow | null;
  if (!row) {
    throw AppError.notFound(`Connect ${definition.name} before using it.`);
  }

  if (row.state === 'REVOKED' || row.state === 'DISCONNECTED') {
    throw AppError.forbidden(`${definition.name} is disconnected. Reconnect it to continue.`);
  }

  let accessToken: string;
  let refreshToken: string | null = null;

  try {
    accessToken = isSealedToken(row.sealedAccessToken)
      ? openToken(row.sealedAccessToken)
      : row.sealedAccessToken;
    refreshToken = row.sealedRefreshToken
      ? isSealedToken(row.sealedRefreshToken)
        ? openToken(row.sealedRefreshToken)
        : row.sealedRefreshToken
      : null;
  } catch {
    // A token we cannot decrypt is a token we cannot use; say so plainly and
    // mark the connection rather than throwing a raw crypto error upstream.
    await markNeedsReauth(row.id, 'Stored credentials could not be read.', db);
    throw AppError.forbidden(
      `${definition.name} authorization expired. Reconnect ${definition.name} to continue.`,
    );
  }

  const expiresAt = toDate(row.expiresAt);
  const tokens: TokenSet = {
    accessToken,
    refreshToken,
    expiresAt,
    scopes: row.scopes ?? [],
    tokenType: 'Bearer',
  };

  if (!expiresAt || expiresAt.getTime() > Date.now()) {
    return { definition, tokens, connectionId: row.id };
  }

  if (!definition.refreshTokens || !refreshToken) {
    await markNeedsReauth(row.id, 'Access token expired with no refresh token.', db);
    throw AppError.forbidden(
      `${definition.name} authorization expired. Reconnect ${definition.name} to continue.`,
    );
  }

  try {
    const refreshed = await definition.refreshTokens({ refreshToken });

    const { error: updateError } = await db
      .from(TABLE)
      .update({
        sealedAccessToken: sealToken(refreshed.accessToken),
        // Only overwrite the refresh token when the provider issued a new one;
        // Google reuses the original, and writing null would break renewal.
        ...(refreshed.refreshToken ? { sealedRefreshToken: sealToken(refreshed.refreshToken) } : {}),
        expiresAt: refreshed.expiresAt ? refreshed.expiresAt.toISOString() : null,
        scopes: refreshed.scopes.length > 0 ? refreshed.scopes : (row.scopes ?? []),
        state: 'CONNECTED',
        lastError: null,
      })
      .eq('id', row.id);

    // A failed write here means we would use a refresh token without recording
    // the rotated result — the exact hazard this module guards against, so it
    // fails loudly rather than returning tokens it could not persist.
    if (updateError) throw new Error(updateError.message);

    return { definition, tokens: refreshed, connectionId: row.id };
  } catch (error) {
    const needsReauth = error instanceof IntegrationError && error.needsReauth;

    if (needsReauth) {
      await markNeedsReauth(row.id, 'Reauthorization required.', db);
    } else {
      await db
        .from(TABLE)
        .update({
          state: 'UNAVAILABLE',
          lastError: 'The provider could not be reached to refresh access.',
        })
        .eq('id', row.id)
        .then(undefined, () => undefined);
    }

    throw AppError.forbidden(
      error instanceof IntegrationError
        ? error.userMessage
        : `${definition.name} could not be refreshed. Reconnect it to continue.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

export interface UpsertConnectionInput {
  userId: string;
  workspaceId: string;
  organizationId: string;
  provider: string;
  tokens: TokenSet;
  accountId: string | null;
  accountLabel: string | null;
  metadata?: Record<string, unknown>;
  db?: Db;
}

/**
 * Stores a completed authorization.
 *
 * Written as an upsert keyed on `(user, workspace, provider)` so reconnecting
 * repairs the existing row — and, importantly, so reconnecting after a
 * `NEEDS_REAUTH` clears the error state instead of leaving a stale message on
 * a working connection. PostgREST has no cross-statement transaction, but the
 * existence check plus the write is idempotent: a repeat run re-applies the
 * same CONNECTED state.
 */
export async function upsertConnection(input: UpsertConnectionInput): Promise<string> {
  const db = input.db ?? supabase;

  if (!input.tokens.refreshToken && !input.tokens.expiresAt) {
    // A provider that returned neither is unusual enough to be worth an
    // explicit failure: it usually means a scope config mistake upstream.
    throw AppError.badRequest(
      'The provider did not grant lasting access. Please try connecting again.',
    );
  }

  const sealedAccess = sealToken(input.tokens.accessToken);
  const sealedRefresh = input.tokens.refreshToken ? sealToken(input.tokens.refreshToken) : null;
  const expiresAt = input.tokens.expiresAt ? input.tokens.expiresAt.toISOString() : null;

  const { data: existing } = await db
    .from(TABLE)
    .select('id')
    .eq('userId', input.userId)
    .eq('workspaceId', input.workspaceId)
    .eq('provider', input.provider)
    .maybeSingle();

  if (existing) {
    const { error } = await db
      .from(TABLE)
      .update({
        state: 'CONNECTED',
        scopes: input.tokens.scopes,
        sealedAccessToken: sealedAccess,
        // Only overwrite the refresh token when the provider issued a new one.
        ...(sealedRefresh ? { sealedRefreshToken: sealedRefresh } : {}),
        expiresAt,
        accountId: input.accountId,
        accountLabel: input.accountLabel,
        lastError: null,
        deletedAt: null,
        metadata: input.metadata ?? {},
      })
      .eq('id', existing.id as string);

    if (error) throw AppError.internal('Failed to update connection', { internal: error.message });

    return existing.id as string;
  }

  const id = createId('integrationConnection');

  const { error } = await db.from(TABLE).insert({
    id,
    provider: input.provider,
    userId: input.userId,
    workspaceId: input.workspaceId,
    organizationId: input.organizationId,
    state: 'CONNECTED',
    scopes: input.tokens.scopes,
    sealedAccessToken: sealedAccess,
    sealedRefreshToken: sealedRefresh,
    expiresAt,
    accountId: input.accountId,
    accountLabel: input.accountLabel,
    metadata: input.metadata ?? {},
  });

  if (error) throw AppError.internal('Failed to store connection', { internal: error.message });

  return id;
}

export async function markNeedsReauth(
  connectionId: string,
  reason: string,
  db: Db = supabase,
): Promise<void> {
  await db
    .from(TABLE)
    .update({ state: 'NEEDS_REAUTH', lastError: reason.slice(0, 500) })
    .eq('id', connectionId)
    .then(undefined, () => undefined);
}

export async function touchSync(connectionId: string, db: Db = supabase): Promise<void> {
  await db
    .from(TABLE)
    .update({ lastSyncAt: new Date().toISOString(), state: 'CONNECTED', lastError: null })
    .eq('id', connectionId)
    .then(undefined, () => undefined);
}

/**
 * Disconnects a connection.
 *
 * The sealed tokens are replaced with an empty placeholder rather than being
 * left in place: a disconnected account that still holds a valid refresh token
 * is a credential we no longer have a reason to keep.
 */
export async function disconnectConnection(
  connectionId: string,
  options: { userId: string; db?: Db },
): Promise<void> {
  const db = options.db ?? supabase;

  const { data: row } = await db
    .from(TABLE)
    .select('id, provider, sealedRefreshToken')
    .eq('id', connectionId)
    .eq('userId', options.userId)
    .is('deletedAt', null)
    .maybeSingle();

  if (!row) throw AppError.notFound('That connection could not be found.');

  const sealedRefreshToken = row.sealedRefreshToken as string | null;

  // Best-effort provider-side revocation before we forget the token.
  if (sealedRefreshToken) {
    try {
      const definition = requireIntegration(row.provider as string);
      if (definition.revoke) {
        const refreshToken = isSealedToken(sealedRefreshToken)
          ? openToken(sealedRefreshToken)
          : sealedRefreshToken;
        await definition.revoke({
          tokens: {
            accessToken: '',
            refreshToken,
            expiresAt: null,
            scopes: [],
            tokenType: 'Bearer',
          },
        });
      }
    } catch {
      // Revocation failing is not a reason to keep the connection: the local
      // grant is what the user asked to remove.
    }
  }

  await db
    .from(TABLE)
    .update({
      state: 'DISCONNECTED',
      sealedAccessToken: sealToken(''),
      sealedRefreshToken: null,
      expiresAt: null,
      deletedAt: new Date().toISOString(),
    })
    .eq('id', row.id as string);

  // Resources pointing at this connection become link-only rather than
  // vanishing: the card stays on the canvas, the Open button still works,
  // but no cached metadata is claimed to be fresh.
  await db
    .from('external_resources')
    .update({ connectionId: null, syncError: 'Account disconnected' })
    .eq('connectionId', row.id as string);
}
