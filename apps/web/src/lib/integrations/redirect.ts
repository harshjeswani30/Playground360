import 'server-only';

/**
 * OAuth redirect URIs.
 *
 * Providers match these byte-for-byte, so they are built in one place. A
 * mismatch here is the single most common cause of an OAuth failure that looks
 * like a provider problem and is actually a configuration typo.
 *
 * `APP_URL` is preferred over `NEXT_PUBLIC_APP_URL` because the redirect is
 * constructed on the server and in production may differ from the public
 * origin (for example behind a proxy that terminates TLS).
 */
export function integrationRedirectUri(provider: string, appUrl?: string): string {
  const base = (appUrl ?? process.env.APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
  return `${base}/api/integrations/${provider}/callback`;
}
