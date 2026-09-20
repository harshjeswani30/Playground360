import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { fail } from '@/lib/api';
import { AppError } from '@playground/shared';
import { requireUserId } from '@/lib/auth';
import { requireWorkspaceAccess } from '@playground/db';
import { decodeState, IntegrationError, requireIntegration } from '@playground/integrations';
import { upsertConnection } from '@/lib/integrations/connections';
import { assertProviderAllowed } from '@/lib/integrations/service';
import { emitActivity } from '@/lib/activity';
import { integrationRedirectUri } from '@/lib/integrations/redirect';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * OAuth callback.
 *
 * The security decisions all happen here, and the order matters:
 *
 *   1. **The state is opened and validated first.** A forged or expired state
 *      is rejected before any code exchange, so an attacker cannot use this
 *      endpoint to bind *their* provider account to a victim's session — the
 *      classic login-CSRF against an integrations feature.
 *   2. **The state's user must match the current session.** The state is
 *      sealed, so its claims are trustworthy, but the browser could still have
 *      switched accounts mid-flow.
 *   3. **The provider must still be permitted.** A workspace administrator may
 *      have disabled it while the user was on the consent screen.
 *
 * Tokens are written straight to the vault and never appear in the redirect.
 * On failure the user is sent back with a short, safe reason code — never a
 * provider error string, which can contain the authorization code.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ provider: string }> },
): Promise<NextResponse> {
  let fallbackReturnTo = '/dashboard';

  try {
    const { provider } = await context.params;
    const url = new URL(request.url);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const providerError = url.searchParams.get('error');

    const userId = await requireUserId();

    if (!state) throw AppError.badRequest('This sign-in link is missing its security token.');

    const decoded = decodeState(state);
    if (!decoded.ok) {
      throw AppError.badRequest(
        decoded.reason === 'expired'
          ? 'This sign-in link has expired. Please start the connection again.'
          : 'This sign-in link could not be verified. Please start the connection again.',
      );
    }

    const claims = decoded.claims;
    fallbackReturnTo = claims.returnTo;

    if (claims.provider !== provider) {
      throw AppError.badRequest('This sign-in link does not match the integration it came from.');
    }

    // The flow must finish as the same user who started it.
    if (claims.userId !== userId) {
      throw AppError.forbidden('Please sign in as the account that started this connection.');
    }

    // The user pressed "Cancel" on the consent screen.
    if (providerError) {
      return redirectWith(fallbackReturnTo, { integration_error: 'cancelled', provider });
    }

    if (!code) throw AppError.badRequest('The provider did not return an authorization code.');

    let definition;
    try {
      definition = requireIntegration(provider);
    } catch {
      throw AppError.notFound('That integration is not available.');
    }

    const access = await requireWorkspaceAccess(userId, claims.workspaceId);
    if (!access.capabilities.has('integration:connect')) {
      throw AppError.forbidden(`You cannot connect ${definition.name} in this workspace.`);
    }

    await assertProviderAllowed(claims.workspaceId, provider);

    const tokens = await definition.exchangeCode({
      code,
      redirectUri: integrationRedirectUri(provider),
      codeVerifier: claims.codeVerifier,
    });

    // Identify the authorizing account for the connection card. A failure here
    // is not fatal: the grant itself succeeded, and a nameless connection is
    // still a working one.
    let account: { id: string | null; label: string | null } = { id: null, label: null };
    try {
      account = await definition.getAccount(tokens);
    } catch {
      // Leave the label empty rather than failing the connection.
    }

    await upsertConnection({
      userId,
      workspaceId: claims.workspaceId,
      organizationId: access.organizationId,
      provider,
      tokens,
      accountId: account.id,
      accountLabel: account.label,
    });

    const headerList = await headers();
    await emitActivity({
      type: 'PERMISSION_CHANGED',
      organizationId: access.organizationId,
      workspaceId: claims.workspaceId,
      actor: { id: userId, name: 'Someone', avatarUrl: null, color: null },
      target: { type: 'workspace', id: claims.workspaceId, label: definition.name },
      source: 'integration',
      metadata: {
        action: 'integration_connected',
        provider,
        account: account.label,
        scopes: tokens.scopes,
      },
      request: { userAgent: headerList.get('user-agent') },
    }).catch(() => undefined);

    return redirectWith(fallbackReturnTo, { integration: 'connected', provider });
  } catch (error) {
    // The token exchange itself failing is the common case worth naming.
    if (error instanceof IntegrationError) {
      return redirectWith(fallbackReturnTo, {
        integration_error: error.needsReauth ? 'denied' : 'failed',
      });
    }

    const response = fail(error);
    if (response.status === 401 || response.status === 403) {
      return NextResponse.redirect(
        new URL(
          `/dashboard?integration_error=unauthorized`,
          process.env.APP_URL ?? 'http://localhost:3000',
        ),
      );
    }

    // Anything unexpected goes back to the app with a generic failure rather
    // than a JSON error page in the middle of a browser redirect.
    try {
      return redirectWith(fallbackReturnTo, { integration_error: 'failed' });
    } catch {
      return response;
    }
  }
}

/**
 * Builds the post-consent redirect.
 *
 * Only a fixed vocabulary of codes crosses this boundary — the UI maps each to
 * a sentence. That keeps a provider's error text (which can echo the
 * authorization code) out of the URL bar and out of browser history.
 */
function redirectWith(
  returnTo: string,
  params: Record<string, string>,
): NextResponse {
  const base = process.env.APP_URL?.trim() || 'http://localhost:3000';
  const target = new URL(safeReturnTo(returnTo), base);

  for (const [key, value] of Object.entries(params)) {
    target.searchParams.set(key, value);
  }

  return NextResponse.redirect(target.toString());
}

function safeReturnTo(value: string): string {
  if (!value.startsWith('/') || value.startsWith('//')) return '/dashboard';
  return value.slice(0, 500);
}
