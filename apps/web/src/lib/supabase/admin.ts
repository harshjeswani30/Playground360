import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * The server-side Supabase client.
 *
 * Uses the **secret (service-role) key**, so it bypasses row-level security and
 * can read and write every table. That is exactly what the app's own
 * authorization layer expects: access is decided in our code from the signed-in
 * user's memberships (see the permissions engine), never delegated to RLS. The
 * key therefore must never reach the browser — this module is `server-only`.
 *
 * One client is memoised per process. `@supabase/supabase-js` keeps no
 * per-request state when used with a static key, so sharing it is safe and
 * avoids reconnecting on every server action.
 */
let client: SupabaseClient | null = null;

export function supabaseAdmin(): SupabaseClient {
  if (client) return client;

  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;

  if (!url || !secret) {
    throw new Error(
      'Supabase is not configured. Set SUPABASE_URL and SUPABASE_SECRET_KEY in .env.',
    );
  }

  client = createClient(url, secret, {
    auth: {
      // No user session on this client: it authenticates with the service key,
      // not a logged-in user, so token refresh and persistence are noise.
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  return client;
}

/** True when the service key is present, for a clean "not configured" message. */
export function supabaseConfigured(): boolean {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  return Boolean(url && process.env.SUPABASE_SECRET_KEY);
}
