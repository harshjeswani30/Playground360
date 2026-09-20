import { notFound, redirect } from 'next/navigation';
import { currentUserId } from '@/lib/auth';
import { supabase } from '@playground/db';
import { resolveWorkspaceAccess } from '@playground/shared';
import {
  capabilityMatrix,
  CATALOGUE,
  INTEGRATION_CATEGORY_LABELS,
  integrationsByCategory,
  type IntegrationCapability,
} from '@playground/integrations';
import { listConnections } from '@/lib/integrations/connections';
import {
  IntegrationCard,
  ConnectedAccountCard,
  PolicyToggle,
  CapabilityLegend,
} from './integration-cards';

export const dynamic = 'force-dynamic';

/**
 * The integration marketplace (§7, §37, §50).
 *
 * Three sections, in the order a person actually needs them:
 *
 *   1. **Your connected accounts.** What is already authorized, by whom, and
 *      when it last worked. A connection that needs re-authorization says so
 *      here rather than failing later inside a document.
 *   2. **Available integrations**, grouped by category. Every card states what
 *      the provider permits *and what it does not* — including the rows we
 *      cannot offer, struck through (§49).
 *   3. **Workspace controls**, visible only to administrators, for turning a
 *      provider off across the whole workspace.
 *
 * Nothing on this page is a mock: a Connect button only appears for a provider
 * this deployment actually has credentials for, and its absence is explained
 * rather than hidden.
 */
export default async function IntegrationsPage({
  params,
}: {
  params: Promise<{ workspaceId: string }>;
}) {
  const { workspaceId } = await params;
  const userId = await currentUserId();
  if (!userId) redirect(`/sign-in?redirectTo=/w/${workspaceId}/integrations`);

  const { data: membership } = await supabase
    .from('workspace_members')
    .select('role, workspace:workspaces!inner(deletedAt)')
    .eq('workspaceId', workspaceId)
    .eq('userId', userId)
    .is('suspendedAt', null)
    .maybeSingle();
  if (!membership) notFound();

  const access = resolveWorkspaceAccess({
    userId,
    workspaceId,
    organizationId: '',
    role: membership.role as never,
  });

  const { data: workspace } = await supabase
    .from('workspaces')
    .select('id, name')
    .eq('id', workspaceId)
    .is('deletedAt', null)
    .maybeSingle();
  if (!workspace) notFound();

  const [connections, policiesRes] = await Promise.all([
    listConnections(userId, workspaceId),
    supabase
      .from('workspace_integration_policies')
      .select('provider, enabled, note')
      .eq('workspaceId', workspaceId),
  ]);

  const policies = policiesRes.data ?? [];

  const policyByProvider = new Map(policies.map((policy) => [policy.provider, policy]));
  const connectionByProvider = new Map(connections.map((connection) => [connection.provider, connection]));

  const canManagePolicy = access.capabilities.has('integration:policy:manage');
  const canConnect = access.capabilities.has('integration:connect');

  const groups = integrationsByCategory();
  const connectedIds = new Set(connections.map((connection) => connection.provider));

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-10">
      <nav className="mb-6 flex items-center gap-2 text-sm text-[var(--color-ink-soft)]">
        <a href="/dashboard" className="hover:text-[var(--color-accent)] hover:underline">
          Dashboard
        </a>
        <span aria-hidden>/</span>
        <a
          href={`/w/${workspaceId}`}
          className="hover:text-[var(--color-accent)] hover:underline"
        >
          {workspace.name}
        </a>
        <span aria-hidden>/</span>
        <span className="font-medium text-[var(--color-ink)]">Integrations</span>
      </nav>

      <header className="mb-8">
        <h1 className="text-2xl font-semibold text-[var(--color-ink)]">Integrations</h1>
        <p className="mt-1 max-w-2xl text-sm leading-relaxed text-[var(--color-ink-soft)]">
          Connect the applications your team already uses. Files you create stay in your own
          Microsoft or Google account — the Playground holds a link to the real document and opens
          it in the real application, rather than keeping a copy.
        </p>
      </header>

      {/* --- 1. Connected accounts ------------------------------------------ */}
      <section className="mb-10">
        <h2 className="mb-3 text-sm font-semibold text-[var(--color-ink)]">Your accounts</h2>

        {connections.length === 0 ? (
          <p className="rounded-lg border border-dashed border-[var(--color-paper-edge)] px-4 py-6 text-center text-[13px] text-[var(--color-ink-soft)]">
            You have not connected any accounts yet. Connecting one lets you create and open real
            documents from inside a playground.
          </p>
        ) : (
          <div className="grid gap-2">
            {connections.map((connection) => (
              <ConnectedAccountCard
                key={connection.id}
                connection={{
                  id: connection.id,
                  provider: connection.provider,
                  providerName: connection.providerName,
                  state: connection.state,
                  accountLabel: connection.accountLabel,
                  lastSyncAt: connection.lastSyncAt ? connection.lastSyncAt.toISOString() : null,
                  lastError: connection.lastError,
                }}
              />
            ))}
          </div>
        )}
      </section>

      {/* --- 2. Marketplace --------------------------------------------------- */}
      <section>
        <h2 className="mb-3 text-sm font-semibold text-[var(--color-ink)]">Available integrations</h2>

        <CapabilityLegend />

        <div className="mt-5 flex flex-col gap-8">
          {groups.map((group) => (
            <div key={group.category}>
              <h3 className="mb-2 text-[11px] font-semibold tracking-wide text-[var(--color-ink-faint)] uppercase">
                {INTEGRATION_CATEGORY_LABELS[group.category]}
              </h3>

              <div className="grid gap-2 sm:grid-cols-2">
                {group.items.map((definition) => {
                  const policy = policyByProvider.get(definition.id);
                  const connection = connectionByProvider.get(definition.id);

                  return (
                    <div key={definition.id} className="flex flex-col gap-2">
                      <IntegrationCard
                        id={definition.id}
                        name={definition.name}
                        provider={definition.provider}
                        description={definition.description}
                        accent={definition.accent}
                        documentationUrl={definition.documentationUrl}
                        capabilities={capabilityMatrix(
                          definition.id,
                          INTERESTING_CAPABILITIES,
                        )}
                        configured={definition.isConfigured()}
                        requiredEnv={[...definition.requiredEnv]}
                        disabledByPolicy={policy?.enabled === false}
                        connectedAs={connection?.accountLabel ?? null}
                        connected={connectedIds.has(definition.id)}
                        canConnect={canConnect}
                        workspaceId={workspaceId}
                      />

                      {canManagePolicy ? (
                        <PolicyToggle
                          workspaceId={workspaceId}
                          provider={definition.id}
                          providerName={definition.name}
                          enabled={policy?.enabled !== false}
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      <LinkProviderSection />

      <footer className="mt-12 border-t border-[var(--color-paper-edge)] pt-5">
        <p className="max-w-3xl text-[11px] leading-relaxed text-[var(--color-ink-faint)]">
          Nothing on this page simulates a third-party product. Where a vendor does not permit its
          editor to be embedded — Microsoft allows it only to Cloud Storage Partner Program members
          through WOPI, and Google does not permit it at all — the Playground opens the real
          application instead of imitating it. See{' '}
          <code className="rounded bg-[var(--color-paper-sunken)] px-1 py-0.5">
            docs/integrations/
          </code>{' '}
          for the per-provider record of what is and is not supported.
        </p>
      </footer>
    </div>
  );
}

/**
 * Providers that work through link attachment.
 *
 * Rendered separately from the adapter-backed cards because the action is
 * different: there is no Connect button, because there is no OAuth flow yet.
 * They still work — paste a Figma, Canva or Jira URL into a playground and it
 * becomes a card that opens the real thing — and the card says exactly that
 * rather than offering a button that would lead nowhere (§49).
 */
function LinkProviderSection() {
  return (
    <section className="mt-10">
      <h2 className="mb-1 text-sm font-semibold text-[var(--color-ink)]">
        Available through links
      </h2>
      <p className="mb-3 max-w-2xl text-[11px] leading-relaxed text-[var(--color-ink-soft)]">
        Paste a link from any of these into a playground and it becomes a card that opens the real
        application. Their file browsers and activity feeds need an OAuth adapter that has not
        shipped yet, so no Connect button is shown.
      </p>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {CATALOGUE.map((entry) => (
          <div
            key={entry.id}
            className="rounded-lg border border-dashed border-[var(--color-paper-edge)] px-3 py-2.5"
          >
            <p className="text-[12px] font-medium text-[var(--color-ink)]">{entry.name}</p>
            <p className="mt-0.5 text-[10px] leading-relaxed text-[var(--color-ink-faint)]">
              {entry.description}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * The capabilities worth showing on a marketplace card.
 *
 * The full vocabulary has twenty-three entries, most of which mean nothing to
 * the person deciding whether to connect. These are the eight that answer
 * "what will this actually let me do, and what will it not".
 */
const INTERESTING_CAPABILITIES: readonly IntegrationCapability[] = [
  'RESOURCE_CREATE',
  'RESOURCE_DISCOVERY',
  'FILE_UPLOAD',
  'COMMENTS',
  'SEARCH',
  'EMBED_VIEW',
  'EMBED_EDIT',
  'WEBHOOKS',
];
