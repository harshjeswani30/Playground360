import type { IntegrationCapability, LaunchMode, ResourceType } from './capabilities.js';
import type { IntegrationCategory, IntegrationDefinition } from './types.js';

/**
 * The integration registry (§4, §54).
 *
 * A single place that knows every provider the deployment can offer. The
 * marketplace, the canvas, the health screen and the OAuth routes all read
 * from here — no provider is ever special-cased in a component.
 *
 * Registration is explicit rather than a directory scan: an import list that a
 * reviewer can read is worth more than dynamic discovery, and it keeps the
 * bundle honest about what it ships.
 */

const registry = new Map<string, IntegrationDefinition>();

export function registerIntegration(definition: IntegrationDefinition): void {
  if (registry.has(definition.id)) {
    throw new Error(`Integration "${definition.id}" is already registered.`);
  }
  registry.set(definition.id, definition);
}

export function getIntegration(id: string): IntegrationDefinition | null {
  return registry.get(id) ?? null;
}

export function requireIntegration(id: string): IntegrationDefinition {
  const definition = registry.get(id);
  if (!definition) throw new Error(`Unknown integration "${id}".`);
  return definition;
}

export function listIntegrations(): IntegrationDefinition[] {
  return [...registry.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Registry grouped for the marketplace, categories in display order. */
export function integrationsByCategory(): { category: IntegrationCategory; items: IntegrationDefinition[] }[] {
  const order: IntegrationCategory[] = [
    'productivity',
    'design',
    'engineering',
    'communication',
    'project_management',
    'storage',
  ];

  const grouped = new Map<IntegrationCategory, IntegrationDefinition[]>();
  for (const definition of listIntegrations()) {
    const bucket = grouped.get(definition.category) ?? [];
    bucket.push(definition);
    grouped.set(definition.category, bucket);
  }

  return order
    .filter((category) => grouped.has(category))
    .map((category) => ({ category, items: grouped.get(category)! }));
}

/** Provider ids, for validation at an API boundary. */
export function integrationIds(): string[] {
  return [...registry.keys()];
}

export function isIntegrationId(value: unknown): value is string {
  return typeof value === 'string' && registry.has(value);
}

/** Only the providers this deployment actually has credentials for. */
export function configuredIntegrations(env: NodeJS.ProcessEnv = process.env): IntegrationDefinition[] {
  return listIntegrations().filter((definition) => definition.isConfigured(env));
}

// ---------------------------------------------------------------------------
// Capability queries
// ---------------------------------------------------------------------------

export function supports(id: string, capability: IntegrationCapability): boolean {
  return registry.get(id)?.capabilities.includes(capability) ?? false;
}

/**
 * The launch modes a resource may actually use.
 *
 * Intersected with the modes the provider declares, so a resource can never
 * be opened in a way its vendor does not permit — an `embedded` launch only
 * exists if the provider lists it.
 */
export function allowedLaunchModes(id: string): LaunchMode[] {
  return [...(registry.get(id)?.launchModes ?? [])];
}

/**
 * Picks the best launch mode for a resource.
 *
 * Preference order is "closest to the user, that actually works": an
 * embeddable preview keeps context, but a real editor hands off. The provider
 * declares which modes exist; this only chooses among them (§6).
 */
export function preferredLaunchMode(
  id: string,
  options: { canEmbed: boolean; canEdit: boolean },
): LaunchMode {
  const modes = allowedLaunchModes(id);

  if (options.canEdit && modes.includes('embedded')) return 'embedded';
  if (options.canEmbed && modes.includes('in_app_panel')) return 'in_app_panel';
  if (options.canEmbed && modes.includes('embedded')) return 'embedded';
  if (modes.includes('new_tab')) return 'new_tab';
  if (modes.includes('deep_link')) return 'deep_link';
  if (modes.includes('external_desktop_app')) return 'external_desktop_app';
  return modes[0] ?? 'new_tab';
}

/** Resource kinds a provider can display, for filtering the picker. */
export function supportedResourceTypes(id: string): ResourceType[] {
  return [...(registry.get(id)?.supportedResourceTypes ?? [])];
}

// ---------------------------------------------------------------------------
// Honest capability reporting (§49)
// ---------------------------------------------------------------------------

export interface CapabilityReportRow {
  capability: IntegrationCapability;
  supported: boolean;
}

/**
 * Every capability the marketplace can display, marked supported or not.
 *
 * The UI shows unsupported rows struck through rather than omitting them —
 * "Full browser editor embedding ✕" is information the user needs, and hiding
 * it would let them assume the absence means they simply have not found the
 * button yet.
 */
export function capabilityMatrix(
  id: string,
  all: readonly IntegrationCapability[],
): CapabilityReportRow[] {
  const definition = registry.get(id);
  const declared = new Set(definition?.capabilities ?? []);
  return all.map((capability) => ({ capability, supported: declared.has(capability) }));
}

// ---------------------------------------------------------------------------
// Test support
// ---------------------------------------------------------------------------

/** Empties the registry. Tests only — a deployment registers once at boot. */
export function clearRegistry(): void {
  registry.clear();
}
