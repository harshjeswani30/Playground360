'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Capability } from '@playground/shared';
import { formatBytes } from '@playground/shared';
import {
  deleteFileAction,
  getDownloadUrlAction,
  listFilesAction,
  type FileListItem,
} from '@/lib/actions/files';
import { uploadFile } from '@/lib/upload-flow';
import { Tooltip, useToast, EmptyState } from '@/components/ui/primitives';
import {
  CheckIcon,
  CloseIcon,
  DownloadIcon,
  FileIcon,
  FolderIcon,
  TrashIcon,
  UploadIcon,
} from '@/components/ui/icons';

/**
 * The file manager panel (§23).
 *
 * A floating overlay, like the chat panel — not a permanent sidebar (§2). Lists
 * the playground's files, uploads with progress, downloads through signed URLs,
 * and deletes (soft, restorable by a host).
 */
export function FileManager({
  playgroundId,
  open,
  onClose,
  can,
}: {
  playgroundId: string;
  open: boolean;
  onClose: () => void;
  can: (capability: Capability) => boolean;
}) {
  const toast = useToast();
  const [files, setFiles] = useState<FileListItem[] | null>(null);
  const [uploading, setUploading] = useState<{ name: string; progress: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    const result = await listFilesAction(playgroundId);
    if (result.ok) setFiles(result.data);
  }, [playgroundId]);

  useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);

  const canUpload = can('file:upload');

  const handleFiles = async (selected: FileList | null) => {
    if (!selected || selected.length === 0) return;

    for (const file of Array.from(selected).slice(0, 10)) {
      setUploading({ name: file.name, progress: 0 });
      try {
        await uploadFile(file, playgroundId, {
          onProgress: (progress) => setUploading({ name: file.name, progress }),
        });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : `${file.name} could not be uploaded.`);
      }
    }

    setUploading(null);
    if (inputRef.current) inputRef.current.value = '';
    void refresh();
  };

  const download = async (file: FileListItem) => {
    const result = await getDownloadUrlAction(file.id);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    // The signed URL is the capability; opening it in a new tab lets the
    // browser handle content disposition.
    window.open(result.data.url, '_blank', 'noopener');
  };

  const remove = async (file: FileListItem) => {
    const result = await deleteFileAction(file.id);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    void refresh();
  };

  if (!open) return null;

  return (
    <div className="overlay top-[76px] right-3 bottom-20 flex w-[min(20rem,calc(100vw-1.5rem))] flex-col">
      <div className="panel-chrome flex min-h-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-[var(--color-chrome-border)] px-4 py-2.5">
          <span className="flex items-center gap-2 text-[13px] font-semibold text-[var(--color-chrome-text)]">
            <FolderIcon size={15} /> Files
          </span>
          <div className="flex items-center gap-2">
            {canUpload ? (
              <Tooltip label="Upload files">
                <button
                  type="button"
                  className="btn btn-primary btn-sm !py-1"
                  onClick={() => inputRef.current?.click()}
                  aria-label="Upload files"
                >
                  <UploadIcon size={13} /> Upload
                </button>
              </Tooltip>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              className="text-[var(--color-chrome-muted)] transition-colors hover:text-[var(--color-chrome-text)]"
              aria-label="Close files"
            >
              <CloseIcon size={15} />
            </button>
          </div>
        </header>

        {/* Hidden input: the real file picker. */}
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          onChange={(event) => void handleFiles(event.target.files)}
          accept="image/*,text/*,application/pdf,.docx,.xlsx,.pptx,.csv,.json,.zip,.sql,.js,.ts,.py,.java,.c,.cpp,.md"
        />

        {uploading ? (
          <div className="border-b border-[var(--color-chrome-border)] px-4 py-2.5">
            <div className="flex items-center justify-between text-[12px] text-[var(--color-chrome-muted)]">
              <span className="truncate">{uploading.name}</span>
              <span className="tabular-nums">{Math.round(uploading.progress * 100)}%</span>
            </div>
            <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-[var(--color-chrome-border)]">
              <div
                className="h-full rounded-full bg-[var(--color-accent)] transition-[width] duration-150"
                style={{ width: `${Math.round(uploading.progress * 100)}%` }}
              />
            </div>
          </div>
        ) : null}

        <div className="chrome-scroll min-h-0 flex-1 overflow-y-auto p-2">
          {files === null ? (
            <div className="space-y-2 p-2">
              {[1, 2, 3].map((i) => (
                <div key={i} className="skeleton h-10 w-full" />
              ))}
            </div>
          ) : files.length === 0 ? (
            <EmptyState
              icon={<FolderIcon size={28} />}
              title="No files yet"
              description={canUpload ? 'Upload documents, images or datasets to use them on the canvas.' : 'Nothing has been shared here yet.'}
            />
          ) : (
            <ul className="divide-y divide-[var(--color-chrome-border)]">
              {files.map((file) => (
                <li key={file.id} className="group flex items-center gap-2 px-2 py-2">
                  <span className="shrink-0 text-[var(--color-chrome-muted)]">
                    <FileIcon size={15} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12.5px] text-[var(--color-chrome-text)]">{file.name}</p>
                    <p className="text-[10.5px] text-[var(--color-chrome-muted)]">
                      {formatBytes(file.sizeBytes)} · {file.uploadedBy}
                      {file.status === 'PENDING' ? ' · uploading…' : ''}
                    </p>
                  </div>
                  {file.status === 'READY' ? (
                    <span className="shrink-0 text-[var(--color-success)] opacity-0 transition-opacity group-hover:opacity-0">
                      <CheckIcon size={12} />
                    </span>
                  ) : null}
                  {file.status === 'READY' ? (
                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                      <Tooltip label="Download">
                        <button
                          type="button"
                          className="rounded p-1 text-[var(--color-chrome-muted)] hover:bg-[var(--color-chrome-hover)] hover:text-[var(--color-chrome-text)]"
                          onClick={() => void download(file)}
                          aria-label={`Download ${file.name}`}
                        >
                          <DownloadIcon size={13} />
                        </button>
                      </Tooltip>
                      <Tooltip label="Delete">
                        <button
                          type="button"
                          className="rounded p-1 text-[var(--color-chrome-muted)] hover:bg-[var(--color-chrome-hover)] hover:text-[#e08a80]"
                          onClick={() => void remove(file)}
                          aria-label={`Delete ${file.name}`}
                        >
                          <TrashIcon size={13} />
                        </button>
                      </Tooltip>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>

        <footer className="border-t border-[var(--color-chrome-border)] px-4 py-2 text-[10px] text-[var(--color-chrome-muted)]">
          Files live in object storage and download through short-lived signed links.
        </footer>
      </div>
    </div>
  );
}
