import { classifyProviderStatus, IntegrationError } from './types.js';

/**
 * The HTTP layer every provider call goes through (§36, §56).
 *
 * Three things happen here that must not be left to each provider to remember:
 *
 *   • **Rate limits are respected.** A 429 is retried with the provider's own
 *     `Retry-After` when it supplies one, and with exponential backoff
 *     otherwise. We never hammer an external API.
 *
 *   • **Tokens are never logged.** The request logger records method, host,
 *     path and duration — never the Authorization header, never a body.
 *
 *   • **Failures become `IntegrationError`.** Call sites get one error type
 *     carrying a message safe to show a user, so no raw `401 invalid_grant`
 *     ever reaches a screen (§55).
 */

export interface RequestMetrics {
  provider: string;
  method: string;
  host: string;
  path: string;
  status: number | null;
  durationMs: number;
  attempt: number;
  retryAfterMs: number | null;
}

export interface HttpClientOptions {
  provider: string;
  /** Injected in tests so no real network call is made. */
  fetchImpl?: typeof fetch;
  defaultHeaders?: Record<string, string>;
  timeoutMs?: number;
  maxAttempts?: number;
  onMetric?: (metric: RequestMetrics) => void;
  /** Test seam: disable sleeping between retries. */
  sleepImpl?: (ms: number) => Promise<void>;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const MAX_BACKOFF_MS = 8_000;

export class HttpClient {
  private readonly provider: string;
  private readonly fetchImpl: typeof fetch;
  private readonly defaultHeaders: Record<string, string>;
  private readonly timeoutMs: number;
  private readonly maxAttempts: number;
  private readonly onMetric: ((metric: RequestMetrics) => void) | undefined;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: HttpClientOptions) {
    this.provider = options.provider;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.defaultHeaders = options.defaultHeaders ?? {};
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    this.onMetric = options.onMetric;
    this.sleep = options.sleepImpl ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async request<T = unknown>(
    url: string,
    init: RequestInit & { expectJson?: boolean } = {},
  ): Promise<T> {
    const method = (init.method ?? 'GET').toUpperCase();
    const parsed = new URL(url);
    const expectJson = init.expectJson ?? true;

    let lastError: unknown = null;

    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      const startedAt = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      let response: Response | null = null;
      let retryAfterMs: number | null = null;

      try {
        response = await this.fetchImpl(url, {
          ...init,
          signal: controller.signal,
          headers: { ...this.defaultHeaders, ...(init.headers as Record<string, string>) },
        });

        const durationMs = Date.now() - startedAt;
        retryAfterMs = retryAfter(response);

        this.onMetric?.({
          provider: this.provider,
          method,
          host: parsed.host,
          path: parsed.pathname,
          status: response.status,
          durationMs,
          attempt,
          retryAfterMs,
        });

        if (response.ok) {
          if (!expectJson) return undefined as T;
          if (response.status === 204) return undefined as T;
          return (await response.json()) as T;
        }

        // A retryable status is worth another attempt; anything else is final.
        const error = classifyProviderStatus(this.provider, response.status);
        if (!error.retryable || attempt === this.maxAttempts) throw error;

        lastError = error;
      } catch (error) {
        const durationMs = Date.now() - startedAt;

        if (!response) {
          this.onMetric?.({
            provider: this.provider,
            method,
            host: parsed.host,
            path: parsed.pathname,
            status: null,
            durationMs,
            attempt,
            retryAfterMs: null,
          });
        }

        // An aborted request is a timeout; both are retryable.
        const isAbort = error instanceof Error && error.name === 'AbortError';
        const isRetryable = isAbort || (error instanceof IntegrationError && error.retryable);

        if (error instanceof IntegrationError && !error.retryable) throw error;
        if (!isRetryable || attempt === this.maxAttempts) {
          if (isAbort) {
            throw new IntegrationError(this.provider, {
              message: `Request to ${parsed.host} timed out after ${this.timeoutMs}ms`,
              userMessage: 'The provider took too long to respond. Try again in a moment.',
              retryable: true,
              cause: error,
            });
          }
          throw error;
        }

        lastError = error;
      } finally {
        clearTimeout(timer);
      }

      const backoff = retryAfterMs ?? Math.min(2 ** attempt * 250, MAX_BACKOFF_MS);
      await this.sleep(backoff);
    }

    throw lastError instanceof Error
      ? lastError
      : new IntegrationError(this.provider, { message: 'Request failed after retries.' });
  }

  get<T = unknown>(url: string, headers?: Record<string, string>): Promise<T> {
    return this.request<T>(url, { method: 'GET', headers });
  }

  post<T = unknown>(
    url: string,
    body: unknown,
    headers: Record<string, string> = {},
  ): Promise<T> {
    return this.request<T>(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  }

  /** Form-encoded POST, which every OAuth token endpoint requires. */
  postForm<T = unknown>(
    url: string,
    form: Record<string, string>,
    headers: Record<string, string> = {},
  ): Promise<T> {
    return this.request<T>(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
      body: new URLSearchParams(form).toString(),
    });
  }
}

/**
 * Reads `Retry-After`, which providers send as either delta-seconds or an
 * HTTP date. Returns milliseconds, clamped to something a request can wait for.
 */
export function retryAfter(response: Response): number | null {
  const header = response.headers.get('retry-after');
  if (!header) return null;

  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.min(Math.max(seconds, 0) * 1000, MAX_BACKOFF_MS);

  const date = Date.parse(header);
  if (Number.isFinite(date)) {
    return Math.min(Math.max(date - Date.now(), 0), MAX_BACKOFF_MS);
  }

  return null;
}
