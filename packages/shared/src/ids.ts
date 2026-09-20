/**
 * Collision-resistant, sortable, URL-safe identifiers.
 *
 * Works identically in Node >= 20 and every modern browser because it only
 * depends on the WebCrypto `getRandomValues` primitive. IDs are prefixed so a
 * bare string in a log line is still traceable to its entity type.
 */

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
const RANDOM_LENGTH = 16;

export const ID_PREFIX = {
  user: 'usr',
  organization: 'org',
  workspace: 'wsp',
  playground: 'pgd',
  membership: 'mbr',
  invitation: 'inv',
  object: 'obj',
  frame: 'frm',
  document: 'doc',
  spreadsheet: 'sht',
  presentation: 'prs',
  slide: 'sld',
  codeProject: 'cpr',
  codeFile: 'cfl',
  file: 'fil',
  folder: 'fld',
  comment: 'cmt',
  question: 'qst',
  activity: 'act',
  audit: 'aud',
  aiRule: 'air',
  aiAlert: 'aia',
  aiSummary: 'ais',
  assignment: 'asg',
  submission: 'sub',
  version: 'ver',
  session: 'ses',
  notification: 'ntf',
  chat: 'cht',
  run: 'run',
  job: 'job',
  integrationConnection: 'icn',
  externalResource: 'xrs',
  webhookEvent: 'whk',
  integrationPolicy: 'ipo',
} as const;

export type IdEntity = keyof typeof ID_PREFIX;
export type IdPrefix = (typeof ID_PREFIX)[IdEntity];

const PREFIX_VALUES: ReadonlySet<string> = new Set(Object.values(ID_PREFIX));

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

function randomSuffix(length = RANDOM_LENGTH): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    out += ALPHABET[bytes[i]! % ALPHABET.length];
  }
  return out;
}

/**
 * `<prefix>_<base36 timestamp><random>` — lexicographically sortable by
 * creation time within a prefix, which keeps B-tree index inserts local.
 *
 * Takes the entity name (`'playground'`) rather than the raw prefix so call
 * sites read clearly and a typo is a compile error.
 */
export function createId(entity: IdEntity): string {
  const timePart = Date.now().toString(36).padStart(9, '0');
  return `${ID_PREFIX[entity]}_${timePart}${randomSuffix()}`;
}

/** Opaque high-entropy token (invite links, realtime handshakes, share links). */
export function createToken(byteLength = 32): string {
  const bytes = randomBytes(byteLength);
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  return hex;
}

/** Short, human-typeable code (join codes). Avoids ambiguous glyphs. */
export function createJoinCode(length = 8): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    out += alphabet[bytes[i]! % alphabet.length];
  }
  return out;
}

export function isId(value: unknown, entity?: IdEntity): value is string {
  if (typeof value !== 'string') return false;
  if (!/^[a-z]{3}_[0-9a-z]{20,40}$/.test(value)) return false;

  const prefix = value.slice(0, 3);
  if (!PREFIX_VALUES.has(prefix)) return false;
  if (entity) return prefix === ID_PREFIX[entity];
  return true;
}

/** Extracts the creation timestamp encoded in an id, or null if unparsable. */
export function idCreatedAt(id: string): Date | null {
  const parts = id.split('_');
  if (parts.length !== 2) return null;
  const ms = parseInt((parts[1] ?? '').slice(0, 9), 36);
  return Number.isFinite(ms) ? new Date(ms) : null;
}
