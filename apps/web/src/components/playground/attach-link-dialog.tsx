'use client';

import { useCallback, useEffect, useState } from 'react';
import { attachLinkAction, previewLinkAction } from '@/lib/actions/integrations';
import { Dialog, Spinner, useToast } from '@/components/ui/primitives';

/**
 * Attach an existing file or link.
 *
 * The paste-a-URL path into the Playground. As the user types, the URL is
 * classified by hostname to show which provider it belongs to and whether it
 * will preview inline — but nothing is fetched and nothing is scraped. The
 * provider is identified from the URL alone, which is why the preview is
 * instant and why it never claims to know a title it has not been told.
 */
export function AttachLinkDialog({
  playgroundId,
  onClose,
  onAttached,
}: {
  playgroundId: string;
  onClose: () => void;
  onAttached: (canvasData: {
    resourceId: string;
    provider: string;
    providerName: string;
    resourceType: string;
    name: string;
    externalUrl: string;
    embedUrl: string | null;
    thumbnailUrl: string | null;
    ownerName: string | null;
    accent: string | undefined;
    launchMode: string;
    stale: boolean;
  }) => void;
}) {
  const toast = useToast();
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{
    providerId: string;
    providerName: string;
    name: string;
    embeds: boolean;
    notes: string[];
  } | null>(null);

  // Debounced, and cancellable: a user typing a long URL should not fire a
  // request per keystroke, and a stale response must not overwrite a newer one.
  useEffect(() => {
    if (url.trim().length < 4) {
      setPreview(null);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      void previewLinkAction(url).then((result) => {
        if (cancelled) return;
        setPreview(result.ok ? result.data : null);
      });
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [url]);

  const attach = useCallback(async () => {
    setBusy(true);
    const result = await attachLinkAction({
      playgroundId,
      url,
      title: title.trim() || null,
    });
    setBusy(false);

    if (!result.ok) {
      toast.error(result.error);
      return;
    }

    onAttached(result.data.canvasData);
    toast.success(`Attached from ${result.data.providerName}.`);
  }, [playgroundId, url, title, onAttached, toast]);

  return (
    <Dialog
      open
      onClose={onClose}
      title="Attach a file or link"
      description="Paste a link from Google Drive, OneDrive, Figma, Canva, GitHub and more. It stays in the original application — this adds a card that opens it."
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void attach();
        }}
        className="flex flex-col gap-3"
      >
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-[var(--color-ink-soft)]">Link</span>
          <input
            type="text"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://docs.google.com/document/d/…"
            autoFocus
            className="rounded-md border border-[var(--color-paper-edge)] bg-[var(--color-paper-raised)] px-2.5 py-2 text-[13px] text-[var(--color-ink)] outline-none focus:border-[var(--color-accent)]"
          />
        </label>

        {preview ? (
          <div className="rounded-md border border-[var(--color-paper-edge)] bg-[var(--color-paper-sunken)] px-3 py-2">
            <p className="text-[11px] font-medium text-[var(--color-ink)]">
              {preview.providerName}
              <span className="ml-2 font-normal text-[var(--color-ink-soft)]">
                {preview.embeds ? 'can preview inline' : 'opens in a new tab'}
              </span>
            </p>
            <ul className="mt-1 flex flex-col gap-0.5">
              {preview.notes.map((note) => (
                <li key={note} className="text-[10px] text-[var(--color-ink-faint)]">
                  {note}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-[var(--color-ink-soft)]">
            Card name <span className="font-normal text-[var(--color-ink-faint)]">(optional)</span>
          </span>
          <input
            type="text"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={preview?.name ?? 'Taken from the link'}
            className="rounded-md border border-[var(--color-paper-edge)] bg-[var(--color-paper-raised)] px-2.5 py-2 text-[13px] text-[var(--color-ink)] outline-none focus:border-[var(--color-accent)]"
          />
        </label>

        <div className="mt-1 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-3 py-1.5 text-[12px] font-medium text-[var(--color-ink-soft)] hover:bg-[rgb(0_0_0/0.05)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || url.trim().length === 0}
            className="flex items-center gap-2 rounded-md bg-[var(--color-accent)] px-3 py-1.5 text-[12px] font-medium text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)] disabled:opacity-60"
          >
            {busy ? <Spinner size={13} /> : null}
            Attach
          </button>
        </div>
      </form>
    </Dialog>
  );
}
