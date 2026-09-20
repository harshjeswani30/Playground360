'use client';

import { completeUploadAction, requestUploadAction } from '@/lib/actions/files';

/**
 * The browser side of the two-step upload (§47).
 *
 * The file's bytes go straight from the browser to object storage on a
 * presigned PUT — they never touch the app server. Only metadata and the
 * completion confirmation pass through the app.
 */

export interface UploadOutcome {
  fileId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

export async function uploadFile(
  file: File,
  playgroundId: string,
  options: { onProgress?: (fraction: number) => void } = {},
): Promise<UploadOutcome> {
  // 1. Ask the app for a ticket (permission check + PENDING row + PUT URL).
  const ticket = await requestUploadAction({
    playgroundId,
    fileName: file.name,
    mimeType: file.type || 'application/octet-stream',
    sizeBytes: file.size,
  });
  if (!ticket.ok) throw new Error(ticket.error);
  const { fileId, uploadUrl, headers } = ticket.data;

  // 2. PUT directly to storage. XMLHttpRequest rather than fetch purely for
  //    progress reporting — an upload that shows nothing feels broken.
  await putWithProgress(uploadUrl, file, headers, options.onProgress);

  // 3. Confirm; the app verifies the object's size before marking it READY.
  const completion = await completeUploadAction({ fileId });
  if (!completion.ok) throw new Error(completion.error);

  options.onProgress?.(1);

  return {
    fileId,
    name: file.name,
    mimeType: file.type || 'application/octet-stream',
    sizeBytes: file.size,
  };
}

function putWithProgress(
  url: string,
  file: File,
  headers: Record<string, string>,
  onProgress?: (fraction: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('PUT', url);

    for (const [key, value] of Object.entries(headers)) {
      try {
        request.setRequestHeader(key, value);
      } catch {
        // Some headers are protected by the browser; the signature already
        // covers what matters.
      }
    }

    request.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(event.loaded / event.total);
      }
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) resolve();
      else reject(new Error(`Storage rejected the upload (${request.status}).`));
    };
    request.onerror = () => reject(new Error('The upload could not reach storage. Check your connection.'));
    request.onabort = () => reject(new Error('The upload was cancelled.'));

    request.send(file);
  });
}
