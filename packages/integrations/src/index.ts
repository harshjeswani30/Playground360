/**
 * `@playground/integrations`
 *
 * The layer that lets the Playground work with the real applications people
 * already use, instead of rebuilding them.
 *
 * Two things are deliberately kept apart:
 *
 *   • **Adapters** (`providers/*`) know how to talk to a specific vendor:
 *     OAuth, API calls, token refresh, launch decisions. Only Microsoft 365
 *     and Google Workspace have full adapters today, because those are the two
 *     whose official APIs let us create and open real files end to end.
 *
 *   • **The catalogue** (`catalogue.ts`) describes every other provider the
 *     marketplace lists, with capability sets taken from the vendors'
 *     published developer surfaces. Those providers work through link
 *     attachment — a real integration that claims exactly what it delivers.
 *
 * Nothing in here embeds a vendor editor that the vendor does not permit, and
 * nothing fabricates activity. See /docs/integrations for the per-provider
 * record of what is supported and what is not.
 */

export * from './capabilities.js';
export * from './types.js';
export * from './crypto.js';
export * from './oauth.js';
export * from './http.js';
export * from './registry.js';
export * from './events.js';
export * from './link.js';
export * from './catalogue.js';
export * from './ooxml.js';

export { createMicrosoftIntegration } from './providers/microsoft.js';
export { createGoogleIntegration } from './providers/google.js';

import { createGoogleIntegration } from './providers/google.js';
import { createMicrosoftIntegration } from './providers/microsoft.js';
import { registerIntegration, getIntegration } from './registry.js';

/**
 * Registers every provider that has a full adapter.
 *
 * Idempotent on purpose. The web app has several entry points that need the
 * registry populated — a server action, an API route, a page render — and
 * Next.js may evaluate each of them in a separate module graph. Throwing on a
 * second registration would make the marketplace work on one route and 500 on
 * another, which is a far worse failure than a guarded no-op.
 */
export function registerBuiltInIntegrations(options: { fetchImpl?: typeof fetch } = {}): void {
  if (getIntegration('microsoft')) return;
  registerIntegration(createMicrosoftIntegration(options));
  registerIntegration(createGoogleIntegration(options));
}

/**
 * Populates the registry if it is empty. Safe to call at module scope from any
 * server entry point.
 */
export function ensureIntegrationsRegistered(): void {
  if (getIntegration('microsoft') && getIntegration('google')) return;
  registerBuiltInIntegrations();
}

/** Providers with first-class adapters. */
export const ADAPTER_PROVIDER_IDS = ['microsoft', 'google'] as const;
