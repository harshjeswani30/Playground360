import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  capabilityMatrix,
  clearRegistry,
  configuredIntegrations,
  getIntegration,
  integrationIds,
  integrationsByCategory,
  isIntegrationId,
  listIntegrations,
  preferredLaunchMode,
  registerIntegration,
  requireIntegration,
  supports,
} from '../src/registry.js';
import { createGoogleIntegration } from '../src/providers/google.js';
import { createMicrosoftIntegration } from '../src/providers/microsoft.js';
import { CATALOGUE, catalogueEntry, identifyProvider } from '../src/catalogue.js';
import { INTEGRATION_CAPABILITIES } from '../src/capabilities.js';

beforeEach(() => {
  clearRegistry();
  registerIntegration(createMicrosoftIntegration());
  registerIntegration(createGoogleIntegration());
});

afterEach(() => {
  clearRegistry();
  delete process.env.MICROSOFT_CLIENT_ID;
  delete process.env.MICROSOFT_CLIENT_SECRET;
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
});

describe('registry', () => {
  it('registers and retrieves providers', () => {
    expect(integrationIds().sort()).toEqual(['google', 'microsoft']);
    expect(getIntegration('google')?.name).toBe('Google Workspace');
    expect(getIntegration('nope')).toBeNull();
  });

  it('refuses a duplicate registration', () => {
    expect(() => registerIntegration(createGoogleIntegration())).toThrow(/already registered/i);
  });

  it('throws a developer-facing error for an unknown id', () => {
    expect(() => requireIntegration('missing')).toThrow(/Unknown integration/);
  });

  it('validates ids coming from a request', () => {
    expect(isIntegrationId('google')).toBe(true);
    expect(isIntegrationId('google" OR 1=1')).toBe(false);
    expect(isIntegrationId(null)).toBe(false);
  });

  it('sorts providers by name', () => {
    expect(listIntegrations().map((i) => i.name)).toEqual(['Google Workspace', 'Microsoft 365']);
  });

  it('groups by category in display order', () => {
    const groups = integrationsByCategory();
    expect(groups).toHaveLength(1);
    expect(groups[0]!.category).toBe('productivity');
    expect(groups[0]!.items).toHaveLength(2);
  });
});

describe('configuredIntegrations', () => {
  it('excludes a provider with no credentials', () => {
    expect(configuredIntegrations({} as NodeJS.ProcessEnv)).toHaveLength(0);
  });

  it('includes a provider once both its keys are present', () => {
    const env = {
      GOOGLE_CLIENT_ID: 'id',
      GOOGLE_CLIENT_SECRET: 'secret',
    } as unknown as NodeJS.ProcessEnv;

    expect(configuredIntegrations(env).map((i) => i.id)).toEqual(['google']);
  });

  it('treats a blank value as missing', () => {
    const env = {
      GOOGLE_CLIENT_ID: '   ',
      GOOGLE_CLIENT_SECRET: 'secret',
    } as unknown as NodeJS.ProcessEnv;

    expect(configuredIntegrations(env)).toHaveLength(0);
  });
});

describe('capability reporting', () => {
  it('marks a declared capability as supported', () => {
    expect(supports('google', 'RESOURCE_CREATE')).toBe(true);
    expect(supports('microsoft', 'FILE_UPLOAD')).toBe(true);
  });

  it('reports an undeclared capability as unsupported', () => {
    // Neither vendor permits their full editor in a third-party frame, so
    // neither may claim it.
    expect(supports('google', 'EMBED_EDIT')).toBe(false);
    expect(supports('microsoft', 'EMBED_EDIT')).toBe(false);
  });

  it('returns false for an unknown provider rather than throwing', () => {
    expect(supports('nope', 'RESOURCE_READ')).toBe(false);
  });

  it('produces a full matrix including unsupported rows', () => {
    const matrix = capabilityMatrix('google', INTEGRATION_CAPABILITIES);

    expect(matrix).toHaveLength(INTEGRATION_CAPABILITIES.length);
    expect(matrix.find((row) => row.capability === 'EMBED_VIEW')?.supported).toBe(true);
    expect(matrix.find((row) => row.capability === 'EMBED_EDIT')?.supported).toBe(false);
  });
});

describe('launch mode selection', () => {
  it('prefers an embed only when the provider allows it', () => {
    // Google declares no 'embedded' mode at all.
    expect(preferredLaunchMode('google', { canEmbed: true, canEdit: false })).not.toBe('embedded');
  });

  it('falls back to a new tab when nothing can be embedded', () => {
    expect(preferredLaunchMode('microsoft', { canEmbed: false, canEdit: false })).toBe('new_tab');
    expect(preferredLaunchMode('google', { canEmbed: false, canEdit: false })).toBe('new_tab');
  });

  it('never invents a mode the provider did not declare', () => {
    for (const id of ['google', 'microsoft']) {
      const modes = requireIntegration(id).launchModes;
      expect(modes).not.toContain('embedded');
    }
  });
});

describe('provider definitions', () => {
  it('declares every environment key it reads', () => {
    expect(requireIntegration('microsoft').requiredEnv).toEqual([
      'MICROSOFT_CLIENT_ID',
      'MICROSOFT_CLIENT_SECRET',
    ]);
  });

  it('offers createResource only where the vendor supports creation', () => {
    expect(typeof requireIntegration('google').createResource).toBe('function');
    expect(typeof requireIntegration('microsoft').createResource).toBe('function');
  });

  it('builds a Microsoft authorization URL without a network call', () => {
    process.env.MICROSOFT_CLIENT_ID = 'ms-client';
    const url = new URL(
      requireIntegration('microsoft').buildAuthorizationUrl({
        state: 's',
        codeChallenge: 'c',
        redirectUri: 'https://app.test/cb',
      }),
    );

    expect(url.host).toBe('login.microsoftonline.com');
    expect(url.searchParams.get('client_id')).toBe('ms-client');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('scope')).toContain('Files.ReadWrite');
  });

  it('requests offline access from Google so a refresh token is issued', () => {
    process.env.GOOGLE_CLIENT_ID = 'g-client';
    const url = new URL(
      requireIntegration('google').buildAuthorizationUrl({
        state: 's',
        codeChallenge: 'c',
        redirectUri: 'https://app.test/cb',
      }),
    );

    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('client_id')).toBe('g-client');
  });

  it('rejects an unopenable resource instead of returning a broken launch', () => {
    const definition = requireIntegration('google');

    expect(() =>
      definition.resolveLaunch({
        externalId: 'x',
        provider: 'google',
        resourceType: 'document',
        name: 'n',
        description: null,
        mimeType: null,
        sizeBytes: null,
        externalUrl: null,
        embedUrl: null,
        thumbnailUrl: null,
        ownerName: null,
        ownerId: null,
        launchMode: 'new_tab',
        capabilities: [],
        modifiedAt: null,
        createdAt: null,
        metadata: {},
        permissions: [],
      }),
    ).toThrow();
  });

  it('notes the vendor restriction on the launch result', () => {
    const definition = requireIntegration('microsoft');
    const result = definition.resolveLaunch({
      externalId: 'x',
      provider: 'microsoft',
      resourceType: 'document',
      name: 'Report.docx',
      description: null,
      mimeType: null,
      sizeBytes: null,
      externalUrl: 'https://contoso.sharepoint.com/:w:/g/abc',
      embedUrl: null,
      thumbnailUrl: null,
      ownerName: null,
      ownerId: null,
      launchMode: 'new_tab',
      capabilities: [],
      modifiedAt: null,
      createdAt: null,
      metadata: {},
      permissions: [],
    });

    expect(result.mode).toBe('new_tab');
    expect(result.requiresNavigation).toBe(true);
    expect(result.note).toMatch(/Office for the web/i);
  });
});

describe('catalogue', () => {
  it('lists every provider the marketplace advertises', () => {
    const ids = CATALOGUE.map((entry) => entry.id).sort();
    expect(ids).toEqual([
      'adobe',
      'asana',
      'autodesk',
      'box',
      'canva',
      'dropbox',
      'figma',
      'github',
      'jira',
      'notion',
      'slack',
      'teams',
      'trello',
      'zoom',
    ]);
  });

  it('marks every catalogue entry as link-only so no dead Connect button appears', () => {
    for (const entry of CATALOGUE) {
      expect(entry.linkOnly).toBe(true);
    }
  });

  it('gives every entry documentation and an icon', () => {
    for (const entry of CATALOGUE) {
      expect(entry.documentationUrl).toMatch(/^https:\/\//);
      expect(entry.icon.length).toBeGreaterThan(0);
      expect(entry.description.length).toBeGreaterThan(10);
    }
  });

  it('does not claim a full editor embed for any vendor that withholds one', () => {
    const claimingEditEmbed = CATALOGUE.filter((entry) =>
      entry.capabilities.includes('EMBED_EDIT'),
    ).map((entry) => entry.id);

    // Only Box and Zoom publish an embeddable editing client.
    expect(claimingEditEmbed.sort()).toEqual(['box', 'zoom']);
  });

  it('identifies providers from a hostname', () => {
    expect(identifyProvider(new URL('https://www.figma.com/file/abc123/Design'))?.id).toBe('figma');
    expect(identifyProvider(new URL('https://github.com/acme/app'))?.id).toBe('github');
    expect(identifyProvider(new URL('https://acme.atlassian.net/browse/PROJ-42'))?.id).toBe('jira');
    expect(identifyProvider(new URL('https://example.com/whatever'))).toBeNull();
  });

  it('extracts a provider resource id from a URL', () => {
    expect(catalogueEntry('figma')!.extractId(new URL('https://figma.com/file/KEY123/Name'))).toBe(
      'KEY123',
    );
    expect(catalogueEntry('github')!.extractId(new URL('https://github.com/acme/app'))).toBe(
      'acme/app',
    );
    expect(
      catalogueEntry('jira')!.extractId(new URL('https://a.atlassian.net/browse/PROJ-42')),
    ).toBe('PROJ-42');
  });

  it('restores a canonical URL from a resource id', () => {
    expect(catalogueEntry('github')!.canonicalUrl!('acme/app')).toBe('https://github.com/acme/app');
  });
});
