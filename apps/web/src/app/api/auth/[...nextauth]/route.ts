import { handlers } from '@/lib/auth';

/**
 * Auth.js route handler.
 *
 * Serves the OAuth callback, CSRF token and session endpoints under
 * `/api/auth/*`. Credential sign-in goes through a server action instead, so
 * it can apply rate limiting and record login attempts before Auth.js sees it.
 */
export const { GET, POST } = handlers;

// The Prisma adapter and Argon2 are Node-only.
export const runtime = 'nodejs';
