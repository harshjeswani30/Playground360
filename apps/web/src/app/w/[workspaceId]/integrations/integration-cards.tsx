'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { IntegrationCapability } from '@playground/integrations';
import { useToast } from '@/components/ui/primitives';

/**
 * Marketplace cards.
 *
 * The rule every card follows: **it never claims something the provider does
 * not permit.** A capability a vendor withholds is rendered struck through
 * rather than omitted, because a missing row lets a user assume they simply
 * have not found the button yet.
 */

const CAPABILITY_LABELS: Record<IntegrationCapability, string> = {
  AUTHENTICATION: 'Sign in with the provider',
  RESOURCE_DISCOVERY: 'Browse your files',
  RESOURCE_CREATE: 'Create new files',
  RESOURCE_READ: 'Read file contents',
  RESOURCE_UPDATE: 'Edit file contents',
  RESOURCE_DELETE: 'Delete files',
  FILE_UPLOAD: 'Upload files from here',
  FILE_DOWNLOAD: 'Download files',
  FILE_EXPORT: 'Export to other formats',
  COMMENTS: 'Read and post comments',
  SHARING: 'Create share links',
  PERMISSIONS: 'Manage who has access',
  EMBED_VIEW: 'Inline read-only preview',
  EMBED_EDIT: 'Full editor inside the Playground',
  DEEP_LINK: 'Open at the provider',
  OPEN_EXTERNAL: 'Open in the real application',
  REALTIME: 'Live co-editing',
  WEBHOOKS: 'Change notifications',
  ACTIVITY: 'Activity from the provider',
  SEARCH: 'Search your files',
  PRESENTATION: 'Use in presentation mode',
  COLLABORATION: 'Multiple editors at once',
  AUTOMATION: 'Automated workflows',
};

export function CapabilityLegend() {
  return (
    <p className="text-[11px] leading-relaxed text-[var(--color-ink-faint)]">
      <span className="font-medium text-[var(--color-ink-soft)]">✓</span> supported through the
      provider&rsquo;s official API &nbsp;·&nbsp;{' '}
      <span className="font-medium text-[var(--color-ink-soft)] line-through">✕</span> the provider
      does not permit it, so we do not offer it
    </p>
  );
}

export function IntegrationCard({
  id,
  name,
  provider,
  description,
  accent,
  documentationUrl,
  capabilities,
  configured,
  requiredEnv,
  disabledByPolicy,
  connected,
  connectedAs,
  canConnect,
  workspaceId,
}: {
  id: string;
  name: string;
  provider: string;
  description: string;
  accent: string;
  documentationUrl: string;
  capabilities: { capability: IntegrationCapability; supported: boolean }[];
  configured: boolean;
  requiredEnv: string[];
  disabledByPolicy: boolean;
  connected: boolean;
  connectedAs: string | null;
  canConnect: boolean;
  workspaceId: string;
}) {
  const [showCapabilities, setShowCapabilities] = useState(false);
  const [pending, startTransition] = useTransition();
  const [disconnecting, setDisconnecting] = useState(false);
  const toast = useToast();
  const router = useRouter();

  const connect = () => {
    // A full-page navigation, not a fetch: the destination is the provider's
    // consent screen, so there is nothing to render client-side.
    const target = `/api/integrations/${id}/connect?workspaceId=${encodeURIComponent(
      workspaceId,
    )}&returnTo=${encodeURIComponent(`/w/${workspaceId}/integrations`)}`;
    window.location.assign(target);
  };

  const disconnect = () => {
    setDisconnecting(true);
    startTransition(async () => {
      const { disconnectIntegrationAction } = await import('@/lib/actions/integrations');
      const result = await disconnectIntegrationAction(
        (await resolveConnectionId(id)) ?? '',
      );
      setDisconnecting(false);

      if (!result.ok) {
        toast.error(result.error);
        return;
      }

      toast.success(`${name} disconnected.`);
      router.refresh();
    });
  };

  return (
    <div className="flex h-full flex-col rounded-lg border border-[var(--color-paper-edge)] bg-[var(--color-paper-raised)] p-3">
      <div className="flex items-start gap-2.5">
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[13px] font-semibold"
          style={{ background: `${accent}1a`, color: accent }}
        >
          {name.slice(0, 1)}
        </span>

        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-[var(--color-ink)]">{name}</p>
          <p className="truncate text-[10px] text-[var(--color-ink-faint)]">{provider}</p>
        </div>

        {connected ? (
          <span className="shrink-0 rounded-full bg-[var(--color-success-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--color-success)]">
            Connected
          </span>
        ) : disabledByPolicy ? (
          <span className="shrink-0 rounded-full bg-[var(--color-warning-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--color-warning)]">
            Turned off
          </span>
        ) : null}
      </div>

      <p className="mt-2 text-[11px] leading-relaxed text-[var(--color-ink-soft)]">{description}</p>

      <button
        type="button"
        onClick={() => setShowCapabilities((value) => !value)}
        className="mt-2 self-start text-[10px] font-medium text-[var(--color-accent)] hover:underline"
        aria-expanded={showCapabilities}
      >
        {showCapabilities ? 'Hide capabilities' : 'What this supports'}
      </button>

      {showCapabilities ? (
        <ul className="mt-1.5 flex flex-col gap-0.5">
          {capabilities.map(({ capability, supported }) => (
            <li
              key={capability}
              className={`flex items-center gap-1.5 text-[10px] ${
                supported
                  ? 'text-[var(--color-ink-soft)]'
                  : 'text-[var(--color-ink-faint)] line-through'
              }`}
            >
              <span aria-hidden>{supported ? '✓' : '✕'}</span>
              {CAPABILITY_LABELS[capability]}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-auto flex items-center gap-2 pt-3">
        {!configured ? (
          <div className="min-w-0 flex-1">
            <p className="text-[10px] leading-snug text-[var(--color-ink-faint)]">
              Not configured on this deployment. An administrator needs to add{' '}
              <code className="rounded bg-[var(--color-paper-sunken)] px-1">
                {requiredEnv.join(', ')}
              </code>
              .
            </p>
          </div>
        ) : disabledByPolicy ? (
          <p className="flex-1 text-[10px] text-[var(--color-ink-faint)]">
            A workspace administrator has turned this off.
          </p>
        ) : connected ? (
          <>
            <p className="min-w-0 flex-1 truncate text-[10px] text-[var(--color-ink-faint)]">
              {connectedAs ?? 'Authorized'}
            </p>
            <button
              type="button"
              disabled={disconnecting || pending}
              onClick={() => void disconnect()}
              className="shrink-0 rounded-md border border-[var(--color-paper-edge)] px-2 py-1 text-[11px] font-medium text-[var(--color-ink-soft)] hover:border-[var(--color-danger)] hover:text-[var(--color-danger)] disabled:opacity-60"
            >
              Disconnect
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={!canConnect}
            onClick={connect}
            className="rounded-md bg-[var(--color-accent)] px-2.5 py-1 text-[11px] font-medium text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)] disabled:opacity-50"
          >
            Connect
          </button>
        )}

        <a
          href={documentationUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0 text-[10px] text-[var(--color-ink-faint)] hover:text-[var(--color-accent)]"
        >
          Docs ↗
        </a>
      </div>
    </div>
  );
}

/**
 * Resolves the connection row id for a provider.
 *
 * The disconnect action takes a connection id, and the card only knows the
 * provider. Kept as a small indirection so the action surface stays keyed on
 * the thing that actually identifies a row.
 */
async function resolveConnectionId(provider: string): Promise<string | null> {
  const { listConnectionsAction } = await import('@/lib/actions/integrations');
  const workspaceId = window.location.pathname.split('/')[2] ?? '';
  const result = await listConnectionsAction(workspaceId);
  if (!result.ok) return null;
  return result.data.find((connection) => connection.provider === provider)?.id ?? null;
}

export function ConnectedAccountCard({
  connection,
}: {
  connection: {
    id: string;
    provider: string;
    providerName: string;
    state: string;
    accountLabel: string | null;
    lastSyncAt: string | null;
    lastError: string | null;
  };
}) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const router = useRouter();

  const needsAttention = connection.state === 'NEEDS_REAUTH' || connection.state === 'UNAVAILABLE';

  const reconnect = () => {
    const workspaceId = window.location.pathname.split('/')[2] ?? '';
    window.location.assign(
      `/api/integrations/${connection.provider}/connect?workspaceId=${encodeURIComponent(
        workspaceId,
      )}&returnTo=${encodeURIComponent(window.location.pathname)}`,
    );
  };

  const disconnect = async () => {
    setBusy(true);
    const { disconnectIntegrationAction } = await import('@/lib/actions/integrations');
    const result = await disconnectIntegrationAction(connection.id);
    setBusy(false);

    if (!result.ok) {
      toast.error(result.error);
      return;
    }

    toast.success(`${connection.providerName} disconnected.`);
    router.refresh();
  };

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[var(--color-paper-edge)] bg-[var(--color-paper-raised)] px-3 py-2.5">
      <span
        className="h-2 w-2 shrink-0 rounded-full"
        style={{
          background: needsAttention
            ? 'var(--color-warning)'
            : connection.state === 'CONNECTED'
              ? 'var(--color-success)'
              : 'var(--color-ink-faint)',
        }}
        aria-hidden
      />

      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium text-[var(--color-ink)]">
          {connection.providerName}
        </p>
        <p className="truncate text-[11px] text-[var(--color-ink-soft)]">
          {connection.accountLabel ?? 'Authorized'}
          {connection.lastSyncAt
            ? ` · last used ${new Date(connection.lastSyncAt).toLocaleDateString()}`
            : ''}
        </p>
        {connection.lastError ? (
          <p className="mt-0.5 text-[11px] text-[var(--color-warning)]">{connection.lastError}</p>
        ) : null}
      </div>

      {needsAttention ? (
        <button
          type="button"
          onClick={reconnect}
          className="rounded-md bg-[var(--color-accent)] px-2.5 py-1 text-[11px] font-medium text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)]"
        >
          Reconnect
        </button>
      ) : null}

      <button
        type="button"
        disabled={busy}
        onClick={() => void disconnect()}
        className="rounded-md border border-[var(--color-paper-edge)] px-2.5 py-1 text-[11px] font-medium text-[var(--color-ink-soft)] hover:border-[var(--color-danger)] hover:text-[var(--color-danger)] disabled:opacity-60"
      >
        Disconnect
      </button>
    </div>
  );
}

export function PolicyToggle({
  workspaceId,
  provider,
  providerName,
  enabled,
}: {
  workspaceId: string;
  provider: string;
  providerName: string;
  enabled: boolean;
}) {
  const [on, setOn] = useState(enabled);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const toggle = async () => {
    const next = !on;
    setBusy(true);

    const { setIntegrationPolicyAction } = await import('@/lib/actions/integrations');
    const result = await setIntegrationPolicyAction({ workspaceId, provider, enabled: next });
    setBusy(false);

    if (!result.ok) {
      toast.error(result.error);
      return;
    }

    setOn(next);
    toast.success(`${providerName} ${next ? 'enabled' : 'disabled'} for this workspace.`);
  };

  return (
    <label className="flex cursor-pointer items-center gap-2 px-1 text-[11px] text-[var(--color-ink-soft)]">
      <input type="checkbox" checked={on} disabled={busy} onChange={() => void toggle()} />
      Allow in this workspace
    </label>
  );
}
