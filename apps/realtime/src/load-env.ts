import { loadRootEnv } from '@playground/shared/env';

/**
 * Loads the root `.env` as a side effect.
 *
 * Imported first in `index.ts`, ahead of `@playground/db`: ES modules evaluate
 * in import order, and the database module builds its Supabase client the
 * moment it loads, so the environment must already be in `process.env` by then.
 */
loadRootEnv();
