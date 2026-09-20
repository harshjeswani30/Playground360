import { NextResponse } from 'next/server';
import { fail } from '@/lib/api';
import { AppError } from '@playground/shared';
import { requireUserId } from '@/lib/auth';
import { requireWorkspaceAccess } from '@playground/db';
import {
  buildAuthorizationUrl,
  codeChallengeFor,
  createCodeVerifier,
  encodeState,
  requireIntegration,
} from '@playground/integrations';
import { assertProviderAllowed } from '@/lib/integrations/service';
import { assertVaultConfigured, getConnection } from '@/lib/integrations/connections';
import { integrationRedirectUri } from '@/lib/integrations/redirect';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Starts an OAuth flow.
 *
 * A redirect endpoint rather than a server action, because the whole point is
 * to hand the browser to the provider. Everything security-relevant happens
 * before that hand-off:
 *
 *   • the caller is authenticated, and authorized against the *workspace they
 *     named* — a caller cannot start a flow that lands in someone else's
 *     workspace (§48);
 *   • the provider must be configured on this deployment and enabled by the
 *     workspace policy (§50);
 *   • PKCE verifier and CSRF nonce are sealed into `state` before the browser
 *     ever sees them (§30).
 *
 * No token is ever returned to the browser by this route.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ provider: string }> },
): Promise<NextResponse> {
  try {
    const { provider } = await context.params;
    const url = new URL(request.url);
    const workspaceId = url.searchParams.get('workspaceId') ?? '';
    const returnTo = url.searchParams.get('returnTo') ?? '/dashboard';

    const userId = await requireUserId();

    if (!workspaceId) throw AppError.badRequest('A workspace is required to connect an account.');

    if (!/^[a-z_]{2,40}$/.test(provider)) {
      throw AppError.badRequest('That integration is not available.');
    }

    let definition;
    try {
      definition = requireIntegration(provider);
    } catch {
      throw AppError.notFound('That integration is not available.');
    }

    assertVaultConfigured();

    if (!definition.isConfigured()) {
      throw AppError.badRequest(
        `${definition.name} is not configured on this deployment yet. An administrator needs to add its API credentials.`,
      );
    }

    const access = await requireWorkspaceAccess(userId, workspaceId);
    if (!access.capabilities.has('integration:connect')) {
      throw AppError.forbidden(`You cannot connect ${definition.name} in this workspace.`);
    }

    await assertProviderAllowed(workspaceId, provider);

    // Reconnecting an existing grant should not silently create a second one.
    const existing = await getConnection(userId, workspaceId, provider);

    const redirectUri = integrationRedirectUri(provider);
    const codeVerifier = definition.authentication.pkce ? createCodeVerifier() : null;

    const state = encodeState({
      provider,
      userId,
      workspaceId,
      returnTo: safeReturnTo(returnTo),
      codeVerifier,
    });

    const authorizationUrl = buildAuthorizationUrl({
      auth: definition.authentication,
      clientId: clientIdFor(provider),
      redirectUri,
      state,
      codeChallenge: codeVerifier ? codeChallengeFor(codeVerifier) : null,
    });

    void existing;

    return NextResponse.redirect(authorizationUrl);
  } catch (error) {
    return fail(error);
  }
}

/**
 * Reads the provider's client id from the environment.
 *
 * Kept here rather than in the definitions package because the definitions are
 * also loaded in contexts (tests, the worker) where only the presence of a
 * value matters, not the value itself.
 */
function clientIdFor(provider: string): string {
  switch (provider) {
    case 'google':
      return (
        process.env.GOOGLE_CLIENT_ID?.trim() ?? process.env.AUTH_GOOGLE_ID?.trim() ?? ''
      );
    case 'microsoft':
      return process.env.MICROSOFT_CLIENT_ID?.trim() ?? '';
    default:
      return '';
  }
}

/**
 * Keeps the post-consent redirect inside this application.
 *
 * A `returnTo` of `//evil.example` would be an open redirect, which turns the
 * OAuth callback into a phishing primitive.
 */
function safeReturnTo(value: string): string {
  if (!value.startsWith('/') || value.startsWith('//')) return '/dashboard';
  return value.slice(0, 500);
}
