'use client';

import { useState } from 'react';
import type { ConnectionSummary } from '@/lib/integrations/connections';
import { Dialog } from '@/components/ui/primitives';
import { DocumentIcon, SheetIcon, SlidesIcon, PlusIcon } from '@/components/ui/icons';

export type CreateKind = 'document' | 'spreadsheet' | 'presentation';

/**
 * Where do you want to create this?
 *
 * The dialog that replaces "always make a native Playground document". It is
 * the honest answer to a real question: a user who has connected Google
 * Workspace expects a spreadsheet to *be* a Google Sheet, and a user who has
 * not connected anything still gets a working Playground document without
 * being forced through an OAuth screen first.
 *
 * Three properties matter:
 *
 *   • **The real products are listed first**, and the provider's actual name is
 *     on the button. There is no generic "Cloud" option that hides which
 *     product is being opened.
 *   • **The Playground option is always present.** Connecting an integration is
 *     never a requirement to get work done.
 *   • **The last choice is remembered**, so the second spreadsheet onwards is
 *     one click — creating in the same place twice is the common case.
 */

const KIND_META: Record<CreateKind, { label: string; Icon: typeof DocumentIcon }> = {
  document: { label: 'document', Icon: DocumentIcon },
  spreadsheet: { label: 'spreadsheet', Icon: SheetIcon },
  presentation: { label: 'presentation', Icon: SlidesIcon },
};

const REMEMBERED_CHOICE_KEY = 'playground:new-resource-choice';

interface ExternalOption {
  provider: string;
  providerName: string;
  accent: string;
  label: string;
  note: string;
}

/**
 * Which of a provider's products corresponds to a resource kind.
 *
 * Written out rather than derived, because the product names are the whole
 * point of the dialog — "Create in Google Workspace" would be a worse label
 * than "Create a Google Sheet".
 */
function externalOptionsFor(kind: CreateKind, connections: ConnectionSummary[]): ExternalOption[] {
  const options: ExternalOption[] = [];

  const byProvider = new Map(connections.map((connection) => [connection.provider, connection]));

  const google = byProvider.get('google');
  if (google) {
    options.push({
      provider: 'google',
      providerName: 'Google Workspace',
      accent: '#1a73e8',
      label:
        kind === 'document' ? 'Google Doc' : kind === 'spreadsheet' ? 'Google Sheet' : 'Google Slides',
      note: google.accountLabel
        ? `Created in ${google.accountLabel}`
        : 'Created in your Google account',
    });
  }

  const microsoft = byProvider.get('microsoft');
  if (microsoft) {
    options.push({
      provider: 'microsoft',
      providerName: 'Microsoft 365',
      accent: '#2f6fd0',
      label:
        kind === 'document'
          ? 'Word document'
          : kind === 'spreadsheet'
            ? 'Excel workbook'
            : 'PowerPoint deck',
      note: microsoft.accountLabel
        ? `Created in ${microsoft.accountLabel}`
        : 'Created in your OneDrive',
    });
  }

  return options;
}

export function NewResourceDialog({
  kind,
  connections,
  busy,
  onChooseNative,
  onChooseProvider,
  onAttachLink,
  onCancel,
}: {
  kind: CreateKind;
  connections: ConnectionSummary[];
  busy: boolean;
  onChooseNative: (remember: boolean) => void;
  onChooseProvider: (provider: string, remember: boolean) => void;
  onAttachLink: () => void;
  onCancel: () => void;
}) {
  const [remember, setRemember] = useState(true);
  const { label, Icon } = KIND_META[kind];
  const external = externalOptionsFor(kind, connections);

  return (
    <Dialog
      open
      onClose={onCancel}
      title={`New ${label}`}
      description={
        external.length > 0
          ? 'Choose where this should live. Files created in Google or Microsoft are real documents in your own account.'
          : 'A Playground document you can draw on and share with everyone here.'
      }
    >
      <div className="flex flex-col gap-2">
        {external.map((option) => (
          <button
            key={option.provider}
            type="button"
            disabled={busy}
            onClick={() => onChooseProvider(option.provider, remember)}
            className="flex items-center gap-3 rounded-lg border border-[var(--color-paper-edge)] bg-[var(--color-paper-raised)] px-3 py-3 text-left transition hover:border-[var(--color-accent)] disabled:opacity-60"
          >
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[15px] font-semibold"
              style={{ background: `${option.accent}1f`, color: option.accent }}
            >
              {option.provider === 'google' ? 'G' : 'M'}
            </span>

            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-[var(--color-ink)]">
                {busy ? 'Creating…' : `Create a ${option.label}`}
              </span>
              <span className="block truncate text-[11px] text-[var(--color-ink-soft)]">
                {option.note}
              </span>
            </span>

            <span className="shrink-0 text-[10px] font-medium tracking-wide text-[var(--color-ink-faint)] uppercase">
              Opens in {option.provider === 'google' ? 'Google' : 'Office'}
            </span>
          </button>
        ))}

        <button
          type="button"
          disabled={busy}
          onClick={() => onChooseNative(remember)}
          className="flex items-center gap-3 rounded-lg border border-[var(--color-paper-edge)] bg-[var(--color-paper-raised)] px-3 py-3 text-left transition hover:border-[var(--color-accent)] disabled:opacity-60"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[var(--color-accent-soft)] text-[var(--color-accent)]">
            <Icon size={17} />
          </span>

          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium text-[var(--color-ink)]">
              New Playground {label}
            </span>
            <span className="block text-[11px] text-[var(--color-ink-soft)]">
              Editable right here, with everyone in this playground
            </span>
          </span>
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={onAttachLink}
          className="flex items-center gap-3 rounded-lg border border-dashed border-[var(--color-paper-edge)] px-3 py-2.5 text-left transition hover:border-[var(--color-accent)] disabled:opacity-60"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[var(--color-paper-sunken)] text-[var(--color-ink-soft)]">
            <PlusIcon size={15} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[12px] font-medium text-[var(--color-ink)]">
              Attach an existing file or link
            </span>
            <span className="block text-[11px] text-[var(--color-ink-soft)]">
              Google Drive, OneDrive, Figma, Canva and more
            </span>
          </span>
        </button>
      </div>

      <label className="mt-3 flex items-center gap-2 text-[11px] text-[var(--color-ink-soft)]">
        <input
          type="checkbox"
          checked={remember}
          onChange={(event) => setRemember(event.target.checked)}
        />
        Remember my choice for new {label}s
      </label>
    </Dialog>
  );
}

/** Reads the remembered choice, if any. Safe on the server. */
export function rememberedChoice(): { source: 'native' | 'provider'; provider?: string } | null {
  if (typeof window === 'undefined') return null;

  try {
    const raw = window.localStorage.getItem(REMEMBERED_CHOICE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as { source?: string; provider?: string };
    if (parsed.source === 'native') return { source: 'native' };
    if (parsed.source === 'provider' && typeof parsed.provider === 'string') {
      return { source: 'provider', provider: parsed.provider };
    }
    return null;
  } catch {
    return null;
  }
}

/** Persists a choice the user asked to remember. */
export function rememberChoice(choice: { source: 'native' | 'provider'; provider?: string }): void {
  if (typeof window === 'undefined') return;

  try {
    window.localStorage.setItem(REMEMBERED_CHOICE_KEY, JSON.stringify(choice));
  } catch {
    // Storage being unavailable is not a reason to fail creation.
  }
}
