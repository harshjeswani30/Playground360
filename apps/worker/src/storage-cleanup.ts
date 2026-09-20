import { S3Client, ListObjectsV2Command, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { supabase } from '@playground/db';

/**
 * Storage cleanup for the worker.
 *
 * Two sources of orphans:
 *   • PENDING/FAILED file rows past their grace window — the upload started
 *     but never completed, so nothing references the object.
 *   • Soft-deleted file rows past the restore window — the row is kept for
 *     recovery, but the object storage copy goes once that window closes.
 *
 * Objects are removed by prefix (org/playground/file-id) so a concurrent
 * upload of a *different* file can never be caught in the sweep.
 */

let client: S3Client | null = null;

function s3(): S3Client | null {
  if (!process.env.S3_ACCESS_KEY_ID || !process.env.S3_SECRET_ACCESS_KEY) return null;
  if (client) return client;

  client = new S3Client({
    region: process.env.S3_REGION || 'us-east-1',
    endpoint: process.env.S3_ENDPOINT || undefined,
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
    },
  });
  return client;
}

/** Deletes an object tree by key prefix. Returns how many objects went. */
export async function deletePrefix(keyPrefix: string): Promise<number> {
  const client = s3();
  if (!client) return 0;

  const bucket = process.env.S3_BUCKET || 'playground-files';
  let deleted = 0;
  let continuationToken: string | undefined;

  do {
    const listing = await client.send(
      new ListObjectsV2Command({ Bucket: bucket, Prefix: keyPrefix, ContinuationToken: continuationToken }),
    );

    const objects = (listing.Contents ?? []).map((object) => ({ Key: object.Key! })).filter((o) => o.Key);
    if (objects.length > 0) {
      await client.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects } }));
      deleted += objects.length;
    }

    continuationToken = listing.IsTruncated ? listing.NextContinuationToken : undefined;
  } while (continuationToken);

  return deleted;
}

export interface CleanupResult {
  expiredUploads: number;
  expiredDeletedFiles: number;
  objectsRemoved: number;
}

export async function cleanupFileStorage(): Promise<CleanupResult> {
  const result: CleanupResult = { expiredUploads: 0, expiredDeletedFiles: 0, objectsRemoved: 0 };

  // 1. Uploads that never completed: PENDING/FAILED older than 24 hours.
  const staleCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data: staleUploads } = await supabase
    .from('files')
    .select('id, storageKey')
    .in('status', ['PENDING', 'FAILED', 'SCAN_FAILED'])
    .lt('updatedAt', staleCutoff)
    .limit(200);

  for (const upload of staleUploads ?? []) {
    result.objectsRemoved += await deletePrefix(upload.storageKey as string);
    await supabase.from('files').delete().eq('id', upload.id as string).then(undefined, () => undefined);
    result.expiredUploads += 1;
  }

  // 2. Soft-deleted files past the 30-day restore window.
  const restoreCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data: expiredDeleted } = await supabase
    .from('files')
    .select('id, storageKey')
    .lt('deletedAt', restoreCutoff)
    .eq('status', 'READY')
    .limit(200);

  for (const file of expiredDeleted ?? []) {
    result.objectsRemoved += await deletePrefix(file.storageKey as string);
    await supabase.from('files').delete().eq('id', file.id as string).then(undefined, () => undefined);
    result.expiredDeletedFiles += 1;
  }

  return result;
}
