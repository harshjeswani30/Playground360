import 'server-only';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createId } from '@playground/shared';
import { sha256Hex } from '@playground/db';

/**
 * Object storage (§47).
 *
 * S3-compatible (MinIO locally, any S3 in production). Files are never stored
 * in PostgreSQL — only their metadata rows and the storage key, which is
 * namespaced by organization so a leaked key cannot be replayed across tenants.
 *
 * All reads and writes go through short-lived signed URLs; the bucket itself is
 * private (the compose setup applies an explicit anonymous-deny policy).
 */

function env(name: string): string {
  return process.env[name] ?? '';
}

const BUCKET = env('S3_BUCKET') || 'playground-files';
const REGION = env('S3_REGION') || 'us-east-1';
const ACCESS_KEY = env('S3_ACCESS_KEY_ID');
const SECRET_KEY = env('S3_SECRET_ACCESS_KEY');
const SIGNED_URL_TTL = Number(env('SIGNED_URL_TTL_SECONDS') || 900);

let client: S3Client | null = null;

function getClient(): S3Client | null {
  if (!ACCESS_KEY || !SECRET_KEY) return null;
  if (client) return client;

  client = new S3Client({
    region: REGION,
    endpoint: env('S3_ENDPOINT') || undefined,
    forcePathStyle: env('S3_FORCE_PATH_STYLE') === 'true',
    credentials: {
      accessKeyId: ACCESS_KEY,
      secretAccessKey: SECRET_KEY,
    },
  });

  return client;
}

export function storageConfigured(): boolean {
  return getClient() !== null;
}

/** Builds the storage key for a file: org-scoped by design (§49). */
export function storageKey(organizationId: string, playgroundId: string | null, fileName: string): string {
  const safeName = fileName
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .slice(0, 120);
  const scope = playgroundId ? `playgrounds/${playgroundId}` : 'workspace';
  return `${organizationId}/${scope}/${createId('file')}-${safeName}`;
}

async function signedUrl(command: PutObjectCommand | GetObjectCommand, ttlSeconds: number): Promise<string> {
  const s3 = getClient();
  if (!s3) throw new Error('Storage is not configured (S3 credentials missing).');
  return getSignedUrl(s3, command, { expiresIn: ttlSeconds });
}

/** A short-lived URL the browser can PUT a file to directly. */
export async function presignUpload(
  key: string,
  mimeType: string,
  ttlSeconds = SIGNED_URL_TTL,
): Promise<string> {
  return signedUrl(
    new PutObjectCommand({ Bucket: BUCKET, Key: key, ContentType: mimeType }),
    ttlSeconds,
  );
}

/** A short-lived URL the browser can download from. */
export async function presignDownload(key: string, ttlSeconds = SIGNED_URL_TTL): Promise<string> {
  return signedUrl(new GetObjectCommand({ Bucket: BUCKET, Key: key }), ttlSeconds);
}

/** Verifies an uploaded object exists and matches the expected size. */
export async function verifyUpload(
  key: string,
  expected: { sizeBytes: number; mimeType: string },
): Promise<{ ok: boolean; reason?: string }> {
  const s3 = getClient();
  if (!s3) return { ok: false, reason: 'storage-not-configured' };

  try {
    const head = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
    if (head.ContentLength !== expected.sizeBytes) {
      return { ok: false, reason: `size-mismatch: ${head.ContentLength} ≠ ${expected.sizeBytes}` };
    }
    if (head.ContentType && expected.mimeType && !head.ContentType.includes(expected.mimeType.split('/')[0])) {
      // Content types can legitimately vary (charset suffixes); only reject a
      // clearly different family (image/* vs text/*).
      return { ok: false, reason: `type-mismatch: ${head.ContentType} ≠ ${expected.mimeType}` };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.name : 'unknown' };
  }
}

export async function deleteObject(key: string): Promise<void> {
  const s3 = getClient();
  if (!s3) return;
  await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key })).catch(() => undefined);
}

/**
 * Content-type gating for uploads (§22, §47).
 *
 * Allowed families cover the formats the product can meaningfully place on a
 * canvas or import into an editor. Executables are excluded outright; archives
 * are limited to importable formats.
 */
const ALLOWED_PREFIXES = ['image/', 'text/', 'application/pdf', 'application/json', 'audio/', 'video/'];
const ALLOWED_EXACT = new Set([
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', // docx
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', // xlsx
  'application/vnd.openxmlformats-officedocument.presentationml.presentation', // pptx
  'application/vnd.oasis.opendocument.text',
  'application/zip',
  'application/x-zip-compressed',
  'application/sql',
  'application/javascript',
  'application/typescript',
  'text/csv',
  'image/svg+xml',
]);
const BLOCKED_EXACT = new Set([
  'application/x-msdownload',
  'application/x-executable',
  'application/x-sharedlib',
  'application/x-dosexec',
]);

export function isAllowedMimeType(mimeType: string): boolean {
  const normalized = mimeType.toLowerCase().split(';')[0]!.trim();
  if (BLOCKED_EXACT.has(normalized)) return false;
  if (ALLOWED_EXACT.has(normalized)) return true;
  return ALLOWED_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

export function maxUploadBytes(): number {
  return Number(env('MAX_UPLOAD_BYTES') || 52_428_800);
}

export { sha256Hex };
