import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * The shared server-side Supabase client.
 *
 * This is the replacement for the shared Prisma client: web server actions,
 * the realtime server and the worker all import it, so there is one connection
 * story for the whole backend.
 *
 * It authenticates with the **secret key** (`SUPABASE_SECRET_KEY`, the
 * new-format service key). That bypasses row-level security, which is correct
 * for this app: authorization is decided in our own permission engine from the
 * signed-in user's memberships, never delegated to RLS. The secret key is
 * therefore server-only and must never be shipped to the browser — the browser
 * uses the publishable key instead.
 *
 * A single instance is memoised across hot reloads, exactly as the Prisma
 * client was, so Next.js recreating modules on every edit does not open a new
 * connection each time.
 */

declare global {
  // eslint-disable-next-line no-var
  var __playgroundSupabase: SupabaseClient | undefined;
}

function build(): SupabaseClient {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;

  if (!url || !secret) {
    throw new Error(
      'Supabase is not configured. Set SUPABASE_URL and SUPABASE_SECRET_KEY before using the database.',
    );
  }

  return createClient(url, secret, {
    auth: { persistSession: false, autoRefreshToken: false },
    // The app owns its own request context; there is no per-user session on
    // this client, so a stable global fetch is all it needs.
    global: { headers: { 'x-application': 'playground' } },
  });
}

export const supabase: SupabaseClient = globalThis.__playgroundSupabase ?? build();

if (process.env.NODE_ENV !== 'production') {
  globalThis.__playgroundSupabase = supabase;
}

/** True when the secret key + URL are present. */
export function supabaseConfigured(): boolean {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  return Boolean(url && process.env.SUPABASE_SECRET_KEY);
}

/**
 * Type of the shared server client.
 *
 * A number of data-access functions accept an optional `db?: Db` argument that
 * once threaded a Prisma transaction handle. PostgREST has no interactive
 * transactions, so `Db` is simply the same supabase-js client; the parameter is
 * kept for call-site compatibility and dependency injection in tests.
 */
export type Db = SupabaseClient;

// ---------------------------------------------------------------------------
// Shared helpers, mirroring the ones the Prisma layer exposed
// ---------------------------------------------------------------------------

/** Filter fragment for soft-deletable rows. Applied as `.is('deletedAt', null)`. */
export const NOT_DELETED_COLUMN = 'deletedAt' as const;

/** Timestamp for a soft delete. */
export function softDeleteData(userId?: string): Record<string, unknown> {
  return userId
    ? { deletedAt: new Date().toISOString(), deletedById: userId }
    : { deletedAt: new Date().toISOString() };
}

/**
 * PostgREST error codes we branch on, the supabase-js analogue of the Prisma
 * error constants.
 */
export const PG_ERROR = {
  /** unique_violation */
  UNIQUE_VIOLATION: '23505',
  /** foreign_key_violation */
  FOREIGN_KEY_VIOLATION: '23503',
  /** PostgREST: no rows returned when one was required. */
  NO_ROWS: 'PGRST116',
} as const;

interface PostgrestErrorShape {
  code?: string;
  message?: string;
  details?: string | null;
}

export function isUniqueViolation(error: unknown, column?: string): boolean {
  const e = error as PostgrestErrorShape | null;
  if (!e || e.code !== PG_ERROR.UNIQUE_VIOLATION) return false;
  if (!column) return true;
  // Postgres reports the constraint/column in the message or details.
  const haystack = `${e.message ?? ''} ${e.details ?? ''}`;
  return haystack.includes(column);
}

export function isNoRows(error: unknown): boolean {
  return (error as PostgrestErrorShape | null)?.code === PG_ERROR.NO_ROWS;
}

/**
 * Health check, the supabase-js replacement for the Prisma `SELECT 1` probe.
 * A HEAD count against a tiny table proves the connection and PostgREST are up.
 */
export async function checkDatabase(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const start = Date.now();
  try {
    const { error } = await supabase.from('organizations').select('id', { count: 'exact', head: true });
    if (error) throw error;
    return { ok: true, latencyMs: Date.now() - start };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
