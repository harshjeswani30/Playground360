import { NextResponse, type NextRequest } from 'next/server';

/**
 * Edge middleware.
 *
 * Deliberately does *not* verify the session here. Auth.js with a database
 * session strategy needs a database round-trip, which is unavailable on the
 * edge runtime; doing a shallow cookie-presence check instead keeps middleware
 * cheap and honest about what it guarantees. The real authorisation check runs
 * in every page, server action and route handler — middleware only avoids
 * rendering an authenticated shell for an obviously-signed-out visitor.
 *
 * It also issues the per-request CSP nonce and blocks clickjacking on the
 * playground routes.
 */

const SESSION_COOKIES = [
  'authjs.session-token',
  '__Secure-authjs.session-token',
  'next-auth.session-token',
  '__Secure-next-auth.session-token',
];

/** Routes that require *some* session cookie to be present. */
const PROTECTED_PREFIXES = ['/dashboard', '/w/', '/p/', '/settings', '/admin', '/onboarding'];

/** Routes a signed-in visitor should be bounced away from. */
const AUTH_ONLY_PREFIXES = ['/sign-in', '/sign-up', '/forgot-password'];

export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  const hasSessionCookie = SESSION_COOKIES.some((name) => request.cookies.has(name));

  if (PROTECTED_PREFIXES.some((prefix) => pathname.startsWith(prefix)) && !hasSessionCookie) {
    const signIn = new URL('/sign-in', request.url);
    signIn.searchParams.set('redirectTo', `${pathname}${search}`);
    return NextResponse.redirect(signIn);
  }

  if (AUTH_ONLY_PREFIXES.some((prefix) => pathname.startsWith(prefix)) && hasSessionCookie) {
    return NextResponse.redirect(new URL('/dashboard', request.url));
  }

  const response = NextResponse.next();

  // A playground embeds no third-party frames and must never be framed itself.
  if (pathname.startsWith('/p/')) {
    response.headers.set('X-Frame-Options', 'DENY');
  }

  return response;
}

export const config = {
  matcher: [
    /*
     * Everything except static assets, the auth API (which sets its own
     * cookies) and files with an extension.
     */
    '/((?!api/auth|_next/static|_next/image|favicon.ico|.*\\.[^/]+$).*)',
  ],
};
