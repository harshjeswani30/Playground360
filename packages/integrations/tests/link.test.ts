import { describe, expect, it } from 'vitest';
import {
  embedUrlFor,
  inferLinkResourceType,
  linkToExternalResource,
  nameFromUrl,
  parseLink,
  parseLinkUrl,
  resolveLinkLaunch,
} from '../src/link.js';
import { catalogueEntry } from '../src/catalogue.js';

describe('parseLinkUrl', () => {
  it('accepts a bare hostname the way a person pastes it', () => {
    expect(parseLinkUrl('figma.com/file/abc').toString()).toBe('https://figma.com/file/abc');
  });

  it('preserves an existing scheme', () => {
    expect(parseLinkUrl('http://localhost:3000/x').protocol).toBe('http:');
  });

  it('rejects a javascript: URL', () => {
    // This must never become a canvas object — an Open button that runs
    // script is a stored XSS with extra steps.
    expect(() => parseLinkUrl('javascript:alert(1)')).toThrow();
  });

  it('rejects a file: URL', () => {
    expect(() => parseLinkUrl('file:///etc/passwd')).toThrow();
  });

  it('rejects empty input', () => {
    expect(() => parseLinkUrl('   ')).toThrow(/paste a link/i);
  });

  it('rejects nonsense', () => {
    expect(() => parseLinkUrl('not a url at all')).toThrow(/does not look like a link/i);
  });
});

describe('nameFromUrl', () => {
  it('prefers a readable slug over an opaque id', () => {
    expect(nameFromUrl(new URL('https://www.canva.com/design/DAF123abc456/marketing-campaign'))).toBe(
      'marketing campaign',
    );
  });

  it('skips a numeric id segment', () => {
    expect(nameFromUrl(new URL('https://example.com/12345/quarterly-report'))).toBe(
      'quarterly report',
    );
  });

  it('falls back to the hostname when nothing is readable', () => {
    expect(nameFromUrl(new URL('https://example.com/a1b2c3d4e5f6a7b8c9d0'))).toBe('example.com');
  });

  it('strips www and an html extension', () => {
    expect(nameFromUrl(new URL('https://www.example.com/about-us.html'))).toBe('about us');
  });
});

describe('inferLinkResourceType', () => {
  it('reads the type from a file extension', () => {
    expect(inferLinkResourceType(new URL('https://x.com/a.pdf'), null)).toBe('pdf');
    expect(inferLinkResourceType(new URL('https://x.com/a.png'), null)).toBe('image');
    expect(inferLinkResourceType(new URL('https://x.com/a.mp4'), null)).toBe('video');
    expect(inferLinkResourceType(new URL('https://x.com/a.zip'), null)).toBe('archive');
    expect(inferLinkResourceType(new URL('https://x.com/a.docx'), null)).toBe('document');
    expect(inferLinkResourceType(new URL('https://x.com/a.xlsx'), null)).toBe('spreadsheet');
  });

  it('reads the type from a provider path', () => {
    expect(
      inferLinkResourceType(new URL('https://github.com/a/b/pull/42'), catalogueEntry('github')),
    ).toBe('pull_request');
    expect(
      inferLinkResourceType(new URL('https://github.com/a/b/issues/7'), catalogueEntry('github')),
    ).toBe('issue');
    expect(
      inferLinkResourceType(new URL('https://acme.atlassian.net/browse/X-1'), catalogueEntry('jira')),
    ).toBe('issue');
  });

  it('defaults to a generic file for an unknown link', () => {
    expect(inferLinkResourceType(new URL('https://example.com/page'), null)).toBe('file');
  });
});

describe('embedUrlFor', () => {
  it('builds the documented Figma embed URL', () => {
    const url = embedUrlFor(
      new URL('https://www.figma.com/file/KEY/Design'),
      catalogueEntry('figma'),
    );
    expect(url).toContain('https://www.figma.com/embed');
    expect(url).toContain('embed_host=playground');
  });

  it('builds the Canva read-only view URL', () => {
    expect(
      embedUrlFor(new URL('https://www.canva.com/design/ABC123/edit'), catalogueEntry('canva')),
    ).toBe('https://www.canva.com/design/ABC123/view?embed');
  });

  it('returns null for a provider with no documented embed', () => {
    // A frame pointed at a page that sends X-Frame-Options: DENY renders
    // blank, which is worse than an honest Open button.
    expect(
      embedUrlFor(new URL('https://acme.atlassian.net/browse/X-1'), catalogueEntry('jira')),
    ).toBeNull();
    expect(embedUrlFor(new URL('https://github.com/a/b'), catalogueEntry('github'))).toBeNull();
    expect(embedUrlFor(new URL('https://example.com/x'), null)).toBeNull();
  });
});

describe('parseLink', () => {
  it('resolves a known provider', () => {
    const link = parseLink({ url: 'https://www.figma.com/file/KEY/Sprint-Board' });

    expect(link.providerId).toBe('figma');
    expect(link.providerName).toBe('Figma');
    expect(link.accent).toBe('#a259ff');
    expect(link.resourceType).toBe('design');
    expect(link.externalId).toBe('KEY');
    expect(link.embedUrl).toContain('figma.com/embed');
    expect(link.launchMode).toBe('in_app_panel');
  });

  it('resolves an unknown host as a generic link', () => {
    const link = parseLink({ url: 'https://example.com/docs/report.pdf' });

    expect(link.providerId).toBe('link');
    expect(link.providerName).toBe('example.com');
    expect(link.resourceType).toBe('pdf');
    expect(link.embedUrl).toBeNull();
    expect(link.launchMode).toBe('new_tab');
  });

  it('prefers a title the user supplied', () => {
    const link = parseLink({ url: 'https://example.com/x', title: 'My Reference' });
    expect(link.name).toBe('My Reference');
  });

  it('explains the vendor restriction in its notes', () => {
    const link = parseLink({ url: 'https://github.com/a/b' });
    expect(link.capabilityNotes.some((note) => /does not allow this to be embedded/i.test(note))).toBe(
      true,
    );
  });
});

describe('linkToExternalResource', () => {
  it('carries the provider identity into the resource', () => {
    const resource = linkToExternalResource(parseLink({ url: 'https://www.figma.com/file/KEY/Name' }));

    expect(resource.provider).toBe('figma');
    expect(resource.name).toBe('Name');
    expect(resource.embedUrl).toContain('figma.com/embed');
    expect(resource.metadata.linkOnly).toBe(true);
    expect(resource.metadata.providerName).toBe('Figma');
  });

  it('falls back to the core capability set for an unknown host', () => {
    const resource = linkToExternalResource(parseLink({ url: 'https://example.com/x' }));
    expect(resource.capabilities).toEqual(['RESOURCE_READ', 'DEEP_LINK', 'OPEN_EXTERNAL']);
  });
});

describe('resolveLinkLaunch', () => {
  it('navigates for a resource with no embed', () => {
    const resource = linkToExternalResource(parseLink({ url: 'https://example.com/x' }));
    const launch = resolveLinkLaunch(resource);

    expect(launch.mode).toBe('new_tab');
    expect(launch.requiresNavigation).toBe(true);
  });

  it('opens in a panel when the provider offers an embed', () => {
    const resource = linkToExternalResource(parseLink({ url: 'https://www.figma.com/file/K/N' }));
    const launch = resolveLinkLaunch(resource);

    expect(launch.mode).toBe('in_app_panel');
    expect(launch.requiresNavigation).toBe(false);
  });

  it('throws rather than returning an unopenable launch', () => {
    const resource = linkToExternalResource(parseLink({ url: 'https://example.com/x' }));
    expect(() => resolveLinkLaunch({ ...resource, externalUrl: null })).toThrow();
  });
});
