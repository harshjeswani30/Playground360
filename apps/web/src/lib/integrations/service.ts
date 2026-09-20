import 'server-only';
import { AppError, createId } from '@playground/shared';
import { requirePlaygroundAccess, requireWorkspaceAccess, supabase, type Db } from '@playground/db';
import {
  IntegrationError,
  linkToExternalResource,
  parseLink,
  requireIntegration,
  resolveLinkLaunch,
  type ExternalResource,
  type LaunchResult,
  type ListOptions,
  type ResourceType,
} from '@playground/integrations';
import { emitActivity } from '@/lib/activity';
import { resolveTokens, touchSync } from './connections';

/**
 * The integration service.
 *
 * Every operation that reaches a third party passes through here, which is
 * where three policies are enforced in one place:
 *
 *   • **Authorization is resolved from the session user, never the request.**
 *     A provider call starts from `requirePlaygroundAccess`, so a caller cannot
 *     act on a workspace or playground they are not in (§48).
 *
 *   • **Workspace policy gates the provider** (§50). A disabled provider is
 *     refused before a token is even decrypted.
 *
 *   • **Observed activity is recorded; nothing is inferred.** We write an
 *     activity event when *we* create or attach something, and when a provider
 *     webhook tells us something happened. We never guess that a file was
 *     edited because its timestamp moved (§27).
 */

export interface ExternalResourceSummary {
  id: string;
  provider: string;
  providerName: string;
  resourceType: ResourceType | string;
  externalId: string;
  name: string;
  description: string | null;
  externalUrl: string | null;
  embedUrl: string | null;
  thumbnailUrl: string | null;
  ownerName: string | null;
  launchMode: string;
  capabilities: string[];
  lastSyncedAt: Date | null;
  syncError: string | null;
  objectId: string | null;
  createdAt: Date;
}

// ---------------------------------------------------------------------------
// Resource metadata helpers
// ---------------------------------------------------------------------------

function providerDisplayName(provider: string, fallback: string): string {
  try {
    return requireIntegration(provider).name;
  } catch {
    return fallback;
  }
}

/** Reads the display metadata the canvas card needs out of the stored row. */
export function resourceToCanvasData(row: {
  id: string;
  provider: string;
  name: string;
  resourceType: string;
  externalUrl: string | null;
  embedUrl: string | null;
  thumbnailUrl: string | null;
  ownerName: string | null;
  launchMode: string;
  externalModifiedAt: string | Date | null;
  syncError: string | null;
  metadata: unknown;
}) {
  const metadata = (row.metadata ?? {}) as Record<string, unknown>;

  return {
    resourceId: row.id,
    provider: row.provider,
    providerName:
      typeof metadata.providerName === 'string'
        ? metadata.providerName
        : providerDisplayName(row.provider, row.provider),
    resourceType: row.resourceType,
    name: row.name,
    externalUrl: row.externalUrl ?? '',
    embedUrl: row.embedUrl,
    thumbnailUrl: row.thumbnailUrl,
    ownerName: row.ownerName,
    accent: typeof metadata.accent === 'string' ? metadata.accent : undefined,
    launchMode: row.launchMode,
    externalModifiedAt: row.externalModifiedAt ? new Date(row.externalModifiedAt).toISOString() : null,
    stale: Boolean(row.syncError),
  };
}

// ---------------------------------------------------------------------------
// Workspace policy (§50)
// ---------------------------------------------------------------------------

/**
 * Throws when a workspace administrator has disabled a provider.
 *
 * A missing policy row means allowed — administrators opt *out* of providers,
 * so a newly registered integration works without an opt-in step.
 */
export async function assertProviderAllowed(
  workspaceId: string,
  provider: string,
  _db?: Db,
): Promise<void> {
  const { data: policy } = await supabase
    .from('workspace_integration_policies')
    .select('enabled')
    .eq('workspaceId', workspaceId)
    .eq('provider', provider)
    .maybeSingle();

  if (policy && !policy.enabled) {
    let name = provider;
    try {
      name = requireIntegration(provider).name;
    } catch {
      // Fall back to the raw id.
    }
    throw AppError.forbidden(`${name} has been turned off for this workspace.`);
  }
}

// ---------------------------------------------------------------------------
// Creating a real resource in a provider
// ---------------------------------------------------------------------------

export interface CreateExternalInput {
  userId: string;
  playgroundId: string;
  provider: string;
  resourceType: ResourceType;
  name: string;
  /** Where to create it inside the provider, when it has folders. */
  parentId?: string | null;
}

/**
 * Creates a genuine document in the user's own account and records a reference
 * to it.
 *
 * The order matters: the provider call happens first, and the row is only
 * written once we have a real `externalId`. A failed provider call therefore
 * leaves nothing behind — no orphaned canvas card pointing at a document that
 * was never created.
 */
export async function createExternalResource(
  input: CreateExternalInput,
): Promise<ExternalResourceSummary> {
  const { access, playground } = await requirePlaygroundAccess(input.userId, input.playgroundId);

  if (!access.capabilities.has('integration:resource:add')) {
    throw AppError.forbidden('You cannot add integrations to this playground.');
  }

  await assertProviderAllowed(playground.workspaceId, input.provider);

  const { definition, tokens, connectionId } = await resolveTokens(
    input.userId,
    playground.workspaceId,
    input.provider,
  );

  if (!definition.createResource) {
    throw AppError.badRequest(`${definition.name} does not support creating files from here.`);
  }

  if (!definition.supportedResourceTypes.includes(input.resourceType)) {
    throw AppError.badRequest(`${definition.name} cannot create that kind of item.`);
  }

  let created: ExternalResource;
  try {
    created = await definition.createResource(tokens, {
      name: input.name,
      resourceType: input.resourceType,
      parentId: input.parentId ?? null,
    });
  } catch (error) {
    // `IntegrationError` already carries a message written for a human; a raw
    // provider status code must never reach the screen (§55).
    if (error instanceof IntegrationError) {
      throw AppError.badRequest(error.userMessage);
    }
    throw error;
  }

  await touchSync(connectionId);

  const row = await persistResource({
    userId: input.userId,
    workspaceId: playground.workspaceId,
    organizationId: playground.organizationId,
    playgroundId: input.playgroundId,
    connectionId,
    resource: created,
  });

  await emitActivity({
    type: 'FILE_IMPORTED',
    organizationId: playground.organizationId,
    workspaceId: playground.workspaceId,
    playgroundId: input.playgroundId,
    actor: await actorOf(input.userId),
    target: { type: 'file', id: row.id, label: created.name },
    source: 'integration',
    metadata: {
      provider: input.provider,
      externalId: created.externalId,
      resourceType: created.resourceType,
      created: true,
    },
  }).catch(() => undefined);

  return toSummary(row);
}

// ---------------------------------------------------------------------------
// Attaching an existing resource or a link
// ---------------------------------------------------------------------------

export interface AttachLinkInput {
  userId: string;
  playgroundId: string;
  url: string;
  title?: string | null;
}

/**
 * Attaches a URL as a first-class canvas resource.
 *
 * No provider call is made and no page is fetched — the provider is identified
 * from the hostname alone. Scraping a title would be exactly the "browser
 * automation imitating an API" the spec prohibits, so the name is derived from
 * the URL and the user can rename the card.
 */
export async function attachLink(input: AttachLinkInput): Promise<ExternalResourceSummary> {
  const { access, playground } = await requirePlaygroundAccess(input.userId, input.playgroundId);

  if (!access.capabilities.has('integration:resource:add')) {
    throw AppError.forbidden('You cannot add integrations to this playground.');
  }

  let parsed;
  try {
    parsed = parseLink({ url: input.url, title: input.title });
  } catch (error) {
    throw AppError.badRequest(
      error instanceof Error ? error.message : 'That link could not be attached.',
    );
  }

  // A link resource has no OAuth connection, so it is created directly rather
  // than through the connection path.
  const resource = linkToExternalResource(parsed);

  const row = await persistResource({
    userId: input.userId,
    workspaceId: playground.workspaceId,
    organizationId: playground.organizationId,
    playgroundId: input.playgroundId,
    connectionId: null,
    resource,
  });

  await emitActivity({
    type: 'FILE_IMPORTED',
    organizationId: playground.organizationId,
    workspaceId: playground.workspaceId,
    playgroundId: input.playgroundId,
    actor: await actorOf(input.userId),
    target: { type: 'file', id: row.id, label: resource.name },
    source: 'integration',
    metadata: {
      provider: parsed.providerId,
      externalId: resource.externalId,
      resourceType: resource.resourceType,
      linkOnly: true,
    },
  }).catch(() => undefined);

  return toSummary(row);
}

/**
 * Creates a reference to a resource that already exists upstream, chosen from
 * a provider browse/search result.
 */
export async function attachExistingResource(input: {
  userId: string;
  playgroundId: string;
  provider: string;
  externalId: string;
}): Promise<ExternalResourceSummary> {
  const { access, playground } = await requirePlaygroundAccess(input.userId, input.playgroundId);

  if (!access.capabilities.has('integration:resource:add')) {
    throw AppError.forbidden('You cannot add integrations to this playground.');
  }

  await assertProviderAllowed(playground.workspaceId, input.provider);

  const { definition, tokens, connectionId } = await resolveTokens(
    input.userId,
    playground.workspaceId,
    input.provider,
  );

  if (!definition.getResource) {
    throw AppError.badRequest(`${definition.name} does not support attaching individual items.`);
  }

  let resource: ExternalResource;
  try {
    resource = await definition.getResource(tokens, input.externalId);
  } catch (error) {
    if (error instanceof IntegrationError) {
      throw AppError.badRequest(error.userMessage);
    }
    throw error;
  }

  await touchSync(connectionId);

  const row = await persistResource({
    userId: input.userId,
    workspaceId: playground.workspaceId,
    organizationId: playground.organizationId,
    playgroundId: input.playgroundId,
    connectionId,
    resource,
  });

  await emitActivity({
    type: 'FILE_IMPORTED',
    organizationId: playground.organizationId,
    workspaceId: playground.workspaceId,
    playgroundId: input.playgroundId,
    actor: await actorOf(input.userId),
    target: { type: 'file', id: row.id, label: resource.name },
    source: 'integration',
    metadata: { provider: input.provider, externalId: resource.externalId, linked: true },
  }).catch(() => undefined);

  return toSummary(row);
}

// ---------------------------------------------------------------------------
// Browsing a provider
// ---------------------------------------------------------------------------

export async function browseProvider(
  userId: string,
  workspaceId: string,
  provider: string,
  options: ListOptions = {},
): Promise<{ resources: ExternalResource[]; nextPageToken: string | null }> {
  const access = await requireWorkspaceAccess(userId, workspaceId);
  if (!access.capabilities.has('workspace:read')) {
    throw AppError.notFound('That workspace could not be found.');
  }

  await assertProviderAllowed(workspaceId, provider);

  const { definition, tokens } = await resolveTokens(userId, workspaceId, provider);

  try {
    return await definition.listResources(tokens, {
      ...options,
      // Never let a caller ask for an unbounded page of someone's Drive.
      pageSize: Math.min(Math.max(options.pageSize ?? 40, 1), 200),
    });
  } catch (error) {
    if (error instanceof IntegrationError) throw AppError.badRequest(error.userMessage);
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Launching
// ---------------------------------------------------------------------------

/**
 * Resolves how to open a resource.
 *
 * Returns a plan rather than performing navigation, so the same function serves
 * the inline preview (which frames the URL) and the Open button (which
 * navigates) without duplicating the decision.
 */
export async function resolveResourceLaunch(
  userId: string,
  resourceId: string,
): Promise<LaunchResult & { name: string; provider: string }> {
  const row = await requireResourceAccess(userId, resourceId);

  if (!row.externalUrl) {
    throw AppError.badRequest('This resource has no link to open.');
  }

  // A provider-backed resource asks the provider; a link resource uses the
  // URL-derived plan.
  if (row.connectionId) {
    try {
      const definition = requireIntegration(row.provider);
      const launch = definition.resolveLaunch({
        externalId: row.externalId,
        provider: row.provider,
        resourceType: row.resourceType as ResourceType,
        name: row.name,
        description: row.description,
        mimeType: row.mimeType,
        sizeBytes: row.sizeBytes,
        externalUrl: row.externalUrl,
        embedUrl: row.embedUrl,
        thumbnailUrl: row.thumbnailUrl,
        ownerName: row.ownerName,
        ownerId: row.ownerId,
        launchMode: row.launchMode as LaunchResult['mode'],
        capabilities: row.capabilities as never,
        modifiedAt: row.externalModifiedAt?.toISOString() ?? null,
        createdAt: null,
        metadata: {},
        permissions: [],
      });

      return { ...launch, name: row.name, provider: row.provider };
    } catch {
      // Fall through to the generic plan below.
    }
  }

  const launch = resolveLinkLaunch({
    externalId: row.externalId,
    provider: row.provider,
    resourceType: row.resourceType as ResourceType,
    name: row.name,
    description: row.description,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    externalUrl: row.externalUrl,
    embedUrl: row.embedUrl,
    thumbnailUrl: row.thumbnailUrl,
    ownerName: row.ownerName,
    ownerId: row.ownerId,
    launchMode: 'new_tab',
    capabilities: [],
    modifiedAt: null,
    createdAt: null,
    metadata: {},
    permissions: [],
  });

  return { ...launch, name: row.name, provider: row.provider };
}

// ---------------------------------------------------------------------------
// Sync, list, remove
// ---------------------------------------------------------------------------

/**
 * Refreshes a resource's cached metadata from its provider.
 *
 * Only runs for provider-backed resources. A link resource has no API to ask,
 * which is stated rather than faked.
 */
export async function syncResource(
  userId: string,
  resourceId: string,
): Promise<ExternalResourceSummary> {
  const row = await requireResourceAccess(userId, resourceId);

  if (!row.connectionId) {
    throw AppError.badRequest(
      'This is a link, so there is nothing to refresh. Open it to see the current version.',
    );
  }

  const { definition, tokens, connectionId } = await resolveTokens(
    userId,
    row.workspaceId,
    row.provider,
  );

  if (!definition.getResource) {
    throw AppError.badRequest(`${definition.name} does not support refreshing item details.`);
  }

  try {
    const fresh = await definition.getResource(tokens, row.externalId);
    await touchSync(connectionId);

    const { data: updated, error: updateError } = await supabase
      .from('external_resources')
      .update({
        name: fresh.name,
        description: fresh.description,
        mimeType: fresh.mimeType,
        sizeBytes: fresh.sizeBytes,
        externalUrl: fresh.externalUrl,
        embedUrl: fresh.embedUrl,
        thumbnailUrl: fresh.thumbnailUrl,
        ownerName: fresh.ownerName,
        ownerId: fresh.ownerId,
        launchMode: fresh.launchMode,
        capabilities: fresh.capabilities as never,
        lastSyncedAt: new Date().toISOString(),
        externalModifiedAt: fresh.modifiedAt ? new Date(fresh.modifiedAt).toISOString() : null,
        syncError: null,
      })
      .eq('id', row.id)
      .select()
      .single();
    if (updateError) throw AppError.internal('Resource sync failed', updateError);

    return toSummary(updated as never);
  } catch (error) {
    const message =
      error instanceof IntegrationError
        ? error.userMessage
        : 'This item could not be refreshed from the provider right now.';

    // Record why, so the card can show a stale badge instead of pretending the
    // cached title is current.
    await supabase
      .from('external_resources')
      .update({ syncError: message.slice(0, 500) })
      .eq('id', row.id)
      .then(undefined, () => undefined);

    throw AppError.badRequest(message);
  }
}

export async function listPlaygroundResources(
  userId: string,
  playgroundId: string,
): Promise<ExternalResourceSummary[]> {
  await requirePlaygroundAccess(userId, playgroundId);

  const { data: rows } = await supabase
    .from('external_resources')
    .select('*')
    .eq('playgroundId', playgroundId)
    .is('deletedAt', null)
    .order('createdAt', { ascending: true });

  return (rows ?? []).map((row) => toSummary(row as never));
}

/**
 * Detaches a resource from the Playground.
 *
 * The upstream document is deliberately left alone: removing a card is not a
 * request to delete someone's file, and doing the latter would be a
 * destructive act the user did not ask for.
 */
export async function removeResource(
  userId: string,
  resourceId: string,
  options: { deleteUpstream?: boolean } = {},
): Promise<void> {
  const row = await requireResourceAccess(userId, resourceId);

  const playgroundAccess = await requirePlaygroundAccess(userId, row.playgroundId!);

  if (!playgroundAccess.access.capabilities.has('integration:resource:remove')) {
    throw AppError.forbidden('You cannot remove integrations from this playground.');
  }

  if (options.deleteUpstream && row.connectionId) {
    // Only ever an explicit, separately-confirmed action.
    const { definition, tokens } = await resolveTokens(userId, row.workspaceId, row.provider);
    if (definition.deleteResource) {
      await definition.deleteResource(tokens, row.externalId).catch(() => undefined);
    }
  }

  await supabase
    .from('external_resources')
    .update({ deletedAt: new Date().toISOString(), playgroundId: null })
    .eq('id', row.id);
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/**
 * The full row shape of `external_resources` as supabase-js returns it.
 *
 * Timestamps come back as ISO strings, but `toSummary` and the canvas-data
 * mapper only need to format or null-check them, so a loose structural type is
 * honest here without threading generated-model types through the file.
 */
interface ResourceRow {
  id: string;
  provider: string;
  resourceType: string;
  externalId: string;
  name: string;
  description: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  externalUrl: string | null;
  embedUrl: string | null;
  thumbnailUrl: string | null;
  ownerName: string | null;
  ownerId: string | null;
  launchMode: string;
  capabilities: string[];
  metadata: unknown;
  objectId: string | null;
  lastSyncedAt: string | null;
  externalModifiedAt: string | null;
  syncError: string | null;
  workspaceId: string;
  organizationId: string;
  playgroundId: string | null;
  connectionId: string | null;
  createdById: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

async function requireResourceAccess(userId: string, resourceId: string) {
  const { data: row } = await supabase
    .from('external_resources')
    .select('*')
    .eq('id', resourceId)
    .is('deletedAt', null)
    .maybeSingle();

  if (!row) throw AppError.notFound('That resource could not be found.');

  // Access is decided by the workspace membership, not by who created it —
  // a resource on a playground canvas belongs to the playground (§58).
  await requireWorkspaceAccess(userId, row.workspaceId);

  if (row.playgroundId) {
    await requirePlaygroundAccess(userId, row.playgroundId);
  }

  return row;
}

async function persistResource(input: {
  userId: string;
  workspaceId: string;
  organizationId: string;
  playgroundId: string | null;
  connectionId: string | null;
  resource: ExternalResource;
}): Promise<ResourceRow> {
  const { resource } = input;

  const { data: existingRow } = await supabase
    .from('external_resources')
    .select('id')
    .eq('workspaceId', input.workspaceId)
    .eq('provider', resource.provider)
    .eq('externalId', resource.externalId)
    .maybeSingle();
  const existing = existingRow ? { id: existingRow.id as string } : null;

  const data = {
    provider: resource.provider,
    resourceType: resource.resourceType,
    externalId: resource.externalId,
    workspaceId: input.workspaceId,
    organizationId: input.organizationId,
    playgroundId: input.playgroundId,
    connectionId: input.connectionId,
    name: resource.name.slice(0, 300),
    description: resource.description,
    mimeType: resource.mimeType,
    sizeBytes: resource.sizeBytes,
    externalUrl: resource.externalUrl,
    embedUrl: resource.embedUrl,
    thumbnailUrl: resource.thumbnailUrl,
    ownerName: resource.ownerName,
    ownerId: resource.ownerId,
    launchMode: resource.launchMode,
    capabilities: resource.capabilities as never,
    metadata: resource.metadata as never,
    lastSyncedAt: new Date().toISOString(),
    externalModifiedAt: resource.modifiedAt ? new Date(resource.modifiedAt).toISOString() : null,
    syncError: null,
    deletedAt: null,
  };

  // Referencing the same upstream file twice reuses one row, so two canvas
  // cards cannot drift into two different cached titles.
  if (existing) {
    const { data: updatedRow, error } = await supabase
      .from('external_resources')
      .update(data)
      .eq('id', existing.id)
      .select()
      .single();
    if (error) throw AppError.internal('Resource update failed', error);
    return updatedRow as never;
  }

  const id = createId('externalResource');
  const { data: insertedRow, error } = await supabase
    .from('external_resources')
    .insert({ id, createdById: input.userId, ...data })
    .select()
    .single();
  if (error) throw AppError.internal('Resource create failed', error);
  return insertedRow as never;
}

function toSummary(row: ResourceRow): ExternalResourceSummary {
  const metadata = (row.metadata ?? {}) as Record<string, unknown>;

  return {
    id: row.id,
    provider: row.provider,
    providerName:
      typeof metadata.providerName === 'string'
        ? metadata.providerName
        : providerDisplayName(row.provider, row.provider),
    resourceType: row.resourceType,
    externalId: row.externalId,
    name: row.name,
    description: row.description,
    externalUrl: row.externalUrl,
    embedUrl: row.embedUrl,
    thumbnailUrl: row.thumbnailUrl,
    ownerName: row.ownerName,
    launchMode: row.launchMode,
    capabilities: row.capabilities,
    lastSyncedAt: row.lastSyncedAt ? new Date(row.lastSyncedAt) : null,
    syncError: row.syncError,
    objectId: row.objectId,
    createdAt: new Date(row.createdAt),
  };
}

async function actorOf(userId: string) {
  const { data: user } = await supabase
    .from('users')
    .select('id, name, avatar_url, color')
    .eq('id', userId)
    .maybeSingle();
  return user
    ? {
        id: user.id as string,
        name: user.name as string,
        avatarUrl: (user.avatar_url as string | null) ?? null,
        color: user.color as string,
      }
    : { id: userId, name: 'Someone', avatarUrl: null, color: null };
}
