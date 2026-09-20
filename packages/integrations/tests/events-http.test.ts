import { describe, expect, it, vi } from 'vitest';
import {
  buildIntegrationEvent,
  dedupeEvents,
  describeIntegrationEvent,
  sortByOccurredAt,
  toIsoTimestamp,
} from '../src/events.js';
import { HttpClient, retryAfter } from '../src/http.js';
import { classifyProviderStatus, IntegrationError } from '../src/types.js';

describe('toIsoTimestamp', () => {
  it('passes through an ISO string', () => {
    expect(toIsoTimestamp('2026-03-04T10:11:12.000Z')).toBe('2026-03-04T10:11:12.000Z');
  });

  it('reads epoch seconds', () => {
    // Providers differ on this and getting it wrong files every event in 1970.
    expect(toIsoTimestamp(1_772_000_000)).toBe(new Date(1_772_000_000_000).toISOString());
  });

  it('reads epoch milliseconds', () => {
    expect(toIsoTimestamp(1_772_000_000_000)).toBe(new Date(1_772_000_000_000).toISOString());
  });

  it('accepts a Date', () => {
    const date = new Date('2026-01-02T03:04:05.000Z');
    expect(toIsoTimestamp(date)).toBe('2026-01-02T03:04:05.000Z');
  });

  it('falls back to now for an unparsable value rather than 1970', () => {
    const before = Date.now();
    const result = Date.parse(toIsoTimestamp('not-a-date'));
    expect(result).toBeGreaterThanOrEqual(before - 1000);
  });

  it('uses now for a missing value', () => {
    expect(Date.parse(toIsoTimestamp(undefined))).toBeGreaterThan(Date.now() - 1000);
  });
});

describe('buildIntegrationEvent', () => {
  it('produces an id, provider and normalised timestamp', () => {
    const event = buildIntegrationEvent({
      provider: 'github',
      type: 'PULL_REQUEST_OPENED',
      externalEventId: 'evt_1',
      occurredAt: '2026-05-05T00:00:00Z',
    });

    expect(event.id).toMatch(/^act_/);
    expect(event.provider).toBe('github');
    expect(event.externalEventId).toBe('evt_1');
    expect(event.occurredAt).toBe('2026-05-05T00:00:00.000Z');
    expect(event.actor).toBeNull();
  });

  it('defaults a missing actor name instead of leaving a blank sentence', () => {
    const event = buildIntegrationEvent({
      provider: 'slack',
      type: 'RESOURCE_UPDATED',
      actor: { externalId: 'U1' },
    });

    expect(event.actor?.name).toBe('Someone');
  });

  it('defaults a resource type', () => {
    const event = buildIntegrationEvent({
      provider: 'box',
      type: 'RESOURCE_CREATED',
      resource: { externalId: 'f1' },
    });

    expect(event.resource?.resourceType).toBe('file');
  });
});

describe('dedupeEvents', () => {
  it('drops a duplicate provider event id', () => {
    const events = [
      buildIntegrationEvent({ provider: 'github', type: 'ISSUE_OPENED', externalEventId: 'e1' }),
      buildIntegrationEvent({ provider: 'github', type: 'ISSUE_OPENED', externalEventId: 'e1' }),
    ];

    expect(dedupeEvents(events)).toHaveLength(1);
  });

  it('keys on provider as well as event id', () => {
    const events = [
      buildIntegrationEvent({ provider: 'github', type: 'ISSUE_OPENED', externalEventId: 'e1' }),
      buildIntegrationEvent({ provider: 'jira', type: 'ISSUE_OPENED', externalEventId: 'e1' }),
    ];

    expect(dedupeEvents(events)).toHaveLength(2);
  });

  it('keeps events with no provider id', () => {
    // Dropping them would discard real activity; the activity sink already
    // dedupes on its own key.
    const events = [
      buildIntegrationEvent({ provider: 'github', type: 'ISSUE_OPENED' }),
      buildIntegrationEvent({ provider: 'github', type: 'ISSUE_OPENED' }),
    ];

    expect(dedupeEvents(events)).toHaveLength(2);
  });

  it('preserves input order', () => {
    const events = [
      buildIntegrationEvent({ provider: 'a', type: 'ISSUE_OPENED', externalEventId: '1' }),
      buildIntegrationEvent({ provider: 'a', type: 'ISSUE_CLOSED', externalEventId: '2' }),
    ];

    expect(dedupeEvents(events).map((e) => e.externalEventId)).toEqual(['1', '2']);
  });
});

describe('sortByOccurredAt', () => {
  it('orders out-of-order deliveries by when they happened', () => {
    const older = buildIntegrationEvent({
      provider: 'x',
      type: 'RESOURCE_CREATED',
      occurredAt: '2026-01-01T00:00:00Z',
    });
    const newer = buildIntegrationEvent({
      provider: 'x',
      type: 'RESOURCE_UPDATED',
      occurredAt: '2026-01-02T00:00:00Z',
    });

    expect(sortByOccurredAt([newer, older]).map((e) => e.type)).toEqual([
      'RESOURCE_CREATED',
      'RESOURCE_UPDATED',
    ]);
  });

  it('does not mutate the input', () => {
    const events = [
      buildIntegrationEvent({ provider: 'x', type: 'ISSUE_CLOSED', occurredAt: '2026-02-01T00:00:00Z' }),
      buildIntegrationEvent({ provider: 'x', type: 'ISSUE_OPENED', occurredAt: '2026-01-01T00:00:00Z' }),
    ];
    const copy = [...events];

    sortByOccurredAt(events);
    expect(events).toEqual(copy);
  });
});

describe('describeIntegrationEvent', () => {
  it('names the actor, the resource and the provider', () => {
    const event = buildIntegrationEvent({
      provider: 'github',
      type: 'PULL_REQUEST_OPENED',
      actor: { externalId: 'u1', name: 'Rahul' },
      resource: { externalId: 'r1', name: 'frontend-app', resourceType: 'repository' },
    });

    expect(describeIntegrationEvent(event)).toBe('Rahul opened a pull request on frontend-app');
  });

  it('copes with a missing resource name', () => {
    const event = buildIntegrationEvent({
      provider: 'canva',
      type: 'RESOURCE_UPDATED',
      actor: { externalId: 'u1', name: 'Priya' },
      resource: { externalId: 'd1' },
    });

    expect(describeIntegrationEvent(event)).toBe('Priya updated a resource in canva');
  });
});

describe('classifyProviderStatus', () => {
  it('marks 401 as needing reauthorization', () => {
    const error = classifyProviderStatus('google', 401);
    expect(error.needsReauth).toBe(true);
    expect(error.retryable).toBe(false);
    expect(error.userMessage).toMatch(/authorized again/i);
  });

  it('marks 429 and 5xx as retryable', () => {
    expect(classifyProviderStatus('google', 429).retryable).toBe(true);
    expect(classifyProviderStatus('google', 503).retryable).toBe(true);
  });

  it('never leaks a raw status code into the user message', () => {
    for (const status of [400, 401, 403, 404, 409, 429, 500, 503]) {
      const error = classifyProviderStatus('google', status);
      expect(error.userMessage).not.toMatch(/\b\d{3}\b/);
    }
  });

  it('explains a 403 in terms of permission, not a number', () => {
    expect(classifyProviderStatus('microsoft', 403).userMessage).toMatch(/permission/i);
  });
});

describe('retryAfter', () => {
  const response = (headers: Record<string, string>) =>
    new Response(null, { status: 429, headers });

  it('reads delta-seconds', () => {
    expect(retryAfter(response({ 'retry-after': '2' }))).toBe(2000);
  });

  it('reads an HTTP date', () => {
    const future = new Date(Date.now() + 3000).toUTCString();
    const value = retryAfter(response({ 'retry-after': future }));
    expect(value).toBeGreaterThan(1000);
    expect(value).toBeLessThanOrEqual(3000);
  });

  it('clamps an absurd delay', () => {
    expect(retryAfter(response({ 'retry-after': '86400' }))).toBe(8000);
  });

  it('returns null when the header is absent', () => {
    expect(retryAfter(response({}))).toBeNull();
  });
});

describe('HttpClient', () => {
  const noSleep = () => Promise.resolve();

  function recorder() {
    const metrics: unknown[] = [];
    return { metrics, onMetric: (m: unknown) => metrics.push(m) };
  }

  it('returns parsed json on success', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ) as unknown as typeof fetch;

    const http = new HttpClient({ provider: 'test', fetchImpl, sleepImpl: noSleep });
    expect(await http.get<{ ok: boolean }>('https://api.test/x')).toEqual({ ok: true });
  });

  it('retries a 429 and succeeds', async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(null, { status: 429, headers: { 'retry-after': '0' } });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as unknown as typeof fetch;

    const http = new HttpClient({ provider: 'test', fetchImpl, sleepImpl: noSleep });
    expect(await http.get('https://api.test/x')).toEqual({ ok: true });
    expect(calls).toBe(2);
  });

  it('retries a 500 up to the attempt limit and then gives up', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(null, { status: 500 }),
    ) as unknown as typeof fetch;

    const http = new HttpClient({
      provider: 'test',
      fetchImpl,
      sleepImpl: noSleep,
      maxAttempts: 3,
    });

    await expect(http.get('https://api.test/x')).rejects.toThrow(IntegrationError);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('does not retry a 403', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(null, { status: 403 }),
    ) as unknown as typeof fetch;

    const http = new HttpClient({ provider: 'test', fetchImpl, sleepImpl: noSleep });
    await expect(http.get('https://api.test/x')).rejects.toMatchObject({
      userMessage: expect.stringMatching(/permission/i),
      retryable: false,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('surfaces a 401 as needing reauthorization', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(null, { status: 401 }),
    ) as unknown as typeof fetch;

    const http = new HttpClient({ provider: 'test', fetchImpl, sleepImpl: noSleep });

    await expect(http.get('https://api.test/x')).rejects.toMatchObject({ needsReauth: true });
  });

  it('returns undefined for a 204 with no body', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(null, { status: 204 }),
    ) as unknown as typeof fetch;

    const http = new HttpClient({ provider: 'test', fetchImpl, sleepImpl: noSleep });
    expect(await http.request('https://api.test/x', { method: 'DELETE' })).toBeUndefined();
  });

  it('reports metrics without any token material', async () => {
    const rec = recorder();
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({}), { status: 200 }),
    ) as unknown as typeof fetch;

    const http = new HttpClient({
      provider: 'test',
      fetchImpl,
      sleepImpl: noSleep,
      onMetric: rec.onMetric,
    });

    await http.get('https://api.test/v1/files?secret=abc', { authorization: 'Bearer top-secret' });

    const metric = rec.metrics[0] as Record<string, unknown>;
    expect(metric.provider).toBe('test');
    expect(metric.host).toBe('api.test');
    expect(metric.status).toBe(200);

    // A logged Authorization header would be a credential leak into
    // whatever collects these metrics.
    const serialised = JSON.stringify(rec.metrics);
    expect(serialised).not.toContain('top-secret');
    expect(serialised).not.toContain('Bearer');
  });

  it('form-encodes a token request', async () => {
    let body: unknown = null;
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      body = init.body;
      return new Response(JSON.stringify({ access_token: 'a' }), { status: 200 });
    }) as unknown as typeof fetch;

    const http = new HttpClient({ provider: 'test', fetchImpl, sleepImpl: noSleep });
    await http.postForm('https://api.test/token', { grant_type: 'authorization_code', code: 'c' });

    expect(String(body)).toBe('grant_type=authorization_code&code=c');
  });

  it('turns a timeout into a retryable, human-readable error', async () => {
    const fetchImpl = vi.fn(async () => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      throw error;
    }) as unknown as typeof fetch;

    const http = new HttpClient({
      provider: 'test',
      fetchImpl,
      sleepImpl: noSleep,
      maxAttempts: 2,
    });

    await expect(http.get('https://api.test/x')).rejects.toMatchObject({
      retryable: true,
      userMessage: expect.stringMatching(/took too long/i),
    });
  });
});
