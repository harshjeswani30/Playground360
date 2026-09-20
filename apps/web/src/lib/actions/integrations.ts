'use server';

import { headers } from 'next/headers';
import {
  AppError,
  attachExistingResourceSchema,
  attachLinkSchema,
  browseProviderSchema,
  createExternalResourceSchema,
  createId,
  disconnectIntegrationSchema,
  integrationPolicySchema,
  removeResourceSchema,
  resourceIdSchema,
} from '@playground/shared';
import { requireWorkspaceAccess, supabase } from '@playground/db';
import {
  linkToExternalResource,
  parseLink,
  type ExternalResource,
  type ResourceType,
} from '@playground/integrations';
import { requireUserId } from '@/lib/auth';
import { enforceRateLimit } from '@/lib/rate-limit';
import { runAction, type ActionResult } from '@/lib/api';
import { emitActivity } from '@/lib/activity';
import { accentFor } from '@/lib/integrations/accents';
import { disconnectConnection, listConnections } from '@/lib/integrations/connections';
import {
  attachExistingResource,
  attachLink,
  browseProvider,
  createExternalResource,
  listPlaygroundResources,
  removeResource,
  resolveResourceLaunch,
  syncResource,
  type ExternalResourceSummary,
} from '@/lib/integrations/service';

/**
 * Integration server actions.
 *
 * Each one resolves authorization from the session before doing anything, and
 * returns an `ActionResult` rather than throwing so a form can render a
 * message without an error boundary swallowing the page.
 */

// ---------------------------------------------------------------------------
// Connections
// ---------------------------------------------------------------------------

export async function listConnectionsAction(
  workspaceId: string,
): Promise<ActionResult<Awaited<ReturnType<typeof listConnections>>>> {
  return runAction(async () => {
    const userId = await requireUserId();
    await requireWorkspaceAccess(userId, workspaceId);
    return listConnections(userId, workspaceId);
  });
}

export async function disconnectIntegrationAction(
  connectionId: string,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const userId = await requireUserId();
    await enforceRateLimit('write', userId);

    const parsed = disconnectIntegrationSchema.parse({ connectionId });

    const { data: connection } = await supabase
      .from('integration_connections')
      .select('id, workspaceId, provider, accountLabel')
      .eq('id', parsed.connectionId)
      .eq('userId', userId)
      .is('deletedAt', null)
      .maybeSingle();

    if (!connection) throw AppError.notFound('That connection could not be found.');

    const access = await requireWorkspaceAccess(userId, connection.workspaceId as string);
    if (!access.capabilities.has('integration:disconnect')) {
      throw AppError.forbidden('You cannot disconnect this account.');
    }

    await disconnectConnection(connection.id, { userId });

    const headerList = await headers();
    await emitActivity({
      type: 'PERMISSION_CHANGED',
      organizationId: access.organizationId,
      workspaceId: connection.workspaceId,
      actor: { id: userId, name: 'Someone', avatarUrl: null, color: null },
      target: {
        type: 'workspace',
        id: connection.workspaceId,
        label: connection.provider,
      },
      source: 'integration',
      metadata: {
        action: 'integration_disconnected',
        provider: connection.provider,
        account: connection.accountLabel,
      },
      request: { userAgent: headerList.get('user-agent') },
    }).catch(() => undefined);

    return null;
  });
}

// ---------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------

/**
 * Creates a real document in the user's provider account and returns the
 * metadata the canvas needs to draw a card for it.
 *
 * The canvas object is created by the caller from this result, not here: the
 * canvas lives in a Yjs document owned by the realtime service, so writing it
 * from a server action would race the CRDT.
 */
export async function createExternalResourceAction(
  input: {
    playgroundId: string;
    provider: string;
    resourceType: string;
    name: string;
    parentId?: string | null;
  },
): Promise<ActionResult<ExternalResourceSummary & { canvasData: ReturnType<typeof canvasDataFor> }>> {
  return runAction(async () => {
    const userId = await requireUserId();
    await enforceRateLimit('create', userId);

    const parsed = createExternalResourceSchema.parse(input);

    const summary = await createExternalResource({
      userId,
      playgroundId: parsed.playgroundId,
      provider: parsed.provider,
      resourceType: parsed.resourceType as ResourceType,
      name: parsed.name,
      parentId: parsed.parentId ?? null,
    });

    return { ...summary, canvasData: canvasDataFor(summary) };
  });
}

export async function attachLinkAction(input: {
  playgroundId: string;
  url: string;
  title?: string | null;
}): Promise<ActionResult<ExternalResourceSummary & { canvasData: ReturnType<typeof canvasDataFor> }>> {
  return runAction(async () => {
    const userId = await requireUserId();
    await enforceRateLimit('write', userId);

    const parsed = attachLinkSchema.parse(input);

    const summary = await attachLink({
      userId,
      playgroundId: parsed.playgroundId,
      url: parsed.url,
      title: parsed.title ?? null,
    });

    return { ...summary, canvasData: canvasDataFor(summary) };
  });
}

export async function attachExistingResourceAction(input: {
  playgroundId: string;
  provider: string;
  externalId: string;
}): Promise<ActionResult<ExternalResourceSummary & { canvasData: ReturnType<typeof canvasDataFor> }>> {
  return runAction(async () => {
    const userId = await requireUserId();
    await enforceRateLimit('write', userId);

    const parsed = attachExistingResourceSchema.parse(input);

    const summary = await attachExistingResource({
      userId,
      playgroundId: parsed.playgroundId,
      provider: parsed.provider,
      externalId: parsed.externalId,
    });

    return { ...summary, canvasData: canvasDataFor(summary) };
  });
}

export async function listResourcesAction(
  playgroundId: string,
): Promise<ActionResult<ExternalResourceSummary[]>> {
  return runAction(async () => {
    const userId = await requireUserId();
    return listPlaygroundResources(userId, playgroundId);
  });
}

export async function browseProviderAction(input: {
  workspaceId: string;
  provider: string;
  query?: string;
  parentId?: string | null;
  pageToken?: string | null;
  pageSize?: number;
}): Promise<ActionResult<{ resources: ExternalResource[]; nextPageToken: string | null }>> {
  return runAction(async () => {
    const userId = await requireUserId();
    await enforceRateLimit('read', userId);

    const parsed = browseProviderSchema.parse(input);

    return browseProvider(userId, parsed.workspaceId, parsed.provider, {
      query: parsed.query,
      parentId: parsed.parentId ?? null,
      pageToken: parsed.pageToken ?? null,
      pageSize: parsed.pageSize,
    });
  });
}

export async function syncResourceAction(
  resourceId: string,
): Promise<ActionResult<ExternalResourceSummary & { canvasData: ReturnType<typeof canvasDataFor> }>> {
  return runAction(async () => {
    const userId = await requireUserId();
    await enforceRateLimit('read', userId);

    const parsed = resourceIdSchema.parse({ resourceId });
    const summary = await syncResource(userId, parsed.resourceId);

    return { ...summary, canvasData: canvasDataFor(summary) };
  });
}

export async function removeResourceAction(input: {
  resourceId: string;
  deleteUpstream?: boolean;
}): Promise<ActionResult<null>> {
  return runAction(async () => {
    const userId = await requireUserId();
    await enforceRateLimit('write', userId);

    const parsed = removeResourceSchema.parse(input);
    await removeResource(userId, parsed.resourceId, {
      deleteUpstream: parsed.deleteUpstream === true,
    });

    return null;
  });
}

/**
 * Resolves how to open a resource.
 *
 * The browser needs this before it can decide between framing the resource and
 * navigating to it, and the decision depends on the provider's documented
 * capabilities — which the client must not be trusted to state.
 */
export async function resolveLaunchAction(
  resourceId: string,
): Promise<ActionResult<Awaited<ReturnType<typeof resolveResourceLaunch>>>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const parsed = resourceIdSchema.parse({ resourceId });
    return resolveResourceLaunch(userId, parsed.resourceId);
  });
}

/**
 * Previews what a pasted URL would become, without attaching it.
 *
 * Pure and side-effect free, so the attach dialog can show the provider name
 * and the embed decision as the user types.
 */
export async function previewLinkAction(
  url: string,
): Promise<ActionResult<{ providerId: string; providerName: string; name: string; embeds: boolean; notes: string[] }>> {
  return runAction(async () => {
    await requireUserId();

    const parsed = attachLinkSchema.shape.url.parse(url);
    const link = parseLink({ url: parsed });
    // Exercise the same conversion the attach path uses, so the preview cannot
    // disagree with what actually gets stored.
    const resource = linkToExternalResource(link);

    return {
      providerId: link.providerId,
      providerName: link.providerName,
      name: resource.name,
      embeds: Boolean(resource.embedUrl),
      notes: link.capabilityNotes,
    };
  });
}

// ---------------------------------------------------------------------------
// Workspace policy (§50)
// ---------------------------------------------------------------------------

export async function setIntegrationPolicyAction(input: {
  workspaceId: string;
  provider: string;
  enabled: boolean;
  note?: string | null;
}): Promise<ActionResult<null>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const parsed = integrationPolicySchema.parse(input);

    const access = await requireWorkspaceAccess(userId, parsed.workspaceId);
    if (!access.capabilities.has('integration:policy:manage')) {
      throw AppError.forbidden('Only workspace administrators can change integration policy.');
    }

    const { data: existing } = await supabase
      .from('workspace_integration_policies')
      .select('id')
      .eq('workspaceId', parsed.workspaceId)
      .eq('provider', parsed.provider)
      .maybeSingle();

    if (existing) {
      await supabase
        .from('workspace_integration_policies')
        .update({
          enabled: parsed.enabled,
          note: parsed.note ?? null,
          updatedById: userId,
        })
        .eq('id', existing.id as string);
    } else {
      await supabase.from('workspace_integration_policies').insert({
        id: createId('integrationPolicy'),
        workspaceId: parsed.workspaceId,
        provider: parsed.provider,
        enabled: parsed.enabled,
        note: parsed.note ?? null,
        updatedById: userId,
      });
    }

    const headerList = await headers();
    await emitActivity({
      type: 'PERMISSION_CHANGED',
      organizationId: access.organizationId,
      workspaceId: parsed.workspaceId,
      actor: { id: userId, name: 'Someone', avatarUrl: null, color: null },
      target: { type: 'workspace', id: parsed.workspaceId, label: parsed.provider },
      source: 'integration',
      previousState: { enabled: !parsed.enabled },
      newState: { enabled: parsed.enabled },
      metadata: { action: 'integration_policy_changed', provider: parsed.provider },
      request: { userAgent: headerList.get('user-agent') },
    }).catch(() => undefined);

    return null;
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The denormalised fields a canvas card needs, in the shape it stores them. */
function canvasDataFor(resource: ExternalResourceSummary) {
  return {
    resourceId: resource.id,
    provider: resource.provider,
    providerName: resource.providerName,
    resourceType: resource.resourceType,
    name: resource.name,
    externalUrl: resource.externalUrl ?? '',
    embedUrl: resource.embedUrl,
    thumbnailUrl: resource.thumbnailUrl,
    ownerName: resource.ownerName,
    accent: accentFor(resource.provider),
    launchMode: resource.launchMode,
    stale: Boolean(resource.syncError),
  };
}
