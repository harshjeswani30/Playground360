// Public surface of the @playground/db package.
//
// History: this used to wrap a Prisma client. The codebase has now moved
// entirely to supabase-js — the schema, migrations and RLS are owned by
// Supabase, and server actions talk to it directly through `supabase` from
// `./supabase.js`. What remains here is the small toolkit that surrounds
// that client: access, tokens, and the helper utilities re-exported from
// supabase for the rest of the workspace.

export { supabase, supabaseConfigured } from './supabase.js';
export * from './supabase.js';
export * from './access.js';
export * from './tokens.js';

// Domain role types live in @playground/shared; re-exported here so the
// data-access layer's consumers can pull them from one place alongside `Db`.
export type { PlaygroundRole, WorkspaceRole } from '@playground/shared';
