import { NextResponse } from 'next/server';
import { ZodError, type ZodSchema } from 'zod';
import { AppError, formatZodError, toAppError } from '@playground/shared';

/**
 * HTTP boundary helpers.
 *
 * Every route handler and server action funnels its errors through here, so a
 * stack trace can never reach a client (§57) and every failure has a stable
 * machine code the UI can branch on.
 */

export function ok<T>(data: T, init?: ResponseInit): NextResponse {
  return NextResponse.json(data, init);
}

export function created<T>(data: T): NextResponse {
  return NextResponse.json(data, { status: 201 });
}

export function noContent(): NextResponse {
  return new NextResponse(null, { status: 204 });
}

export function fail(error: unknown): NextResponse {
  const appError = normalise(error);

  if (appError.status >= 500) {
    // Internal details are logged, never serialised.
    // eslint-disable-next-line no-console
    console.error('[api]', appError.code, appError.internal ?? appError.message, appError.cause ?? '');
  }

  const headers: Record<string, string> = {};
  if (appError.code === 'RATE_LIMITED') {
    const retryAfter = appError.meta?.retryAfterSeconds;
    if (typeof retryAfter === 'number') headers['Retry-After'] = String(Math.ceil(retryAfter));
  }

  return NextResponse.json(appError.toJSON(), { status: appError.status, headers });
}

function normalise(error: unknown): AppError {
  if (error instanceof ZodError) return AppError.validation(formatZodError(error));

  if (error instanceof Error && error.message === 'UNAUTHENTICATED') {
    return AppError.unauthenticated();
  }

  return toAppError(error);
}

/** Parses and validates a JSON request body. */
export async function parseBody<T>(request: Request, schema: ZodSchema<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw AppError.badRequest('The request body must be valid JSON.');
  }

  const result = schema.safeParse(raw);
  if (!result.success) throw AppError.validation(formatZodError(result.error));
  return result.data;
}

/** Parses and validates query-string parameters. */
export function parseQuery<T>(request: Request, schema: ZodSchema<T>): T {
  const url = new URL(request.url);
  const raw: Record<string, unknown> = {};

  for (const [key, value] of url.searchParams.entries()) {
    // Repeated keys become arrays so `types=A&types=B` parses as a list.
    const existing = raw[key];
    if (existing === undefined) raw[key] = value;
    else if (Array.isArray(existing)) existing.push(value);
    else raw[key] = [existing, value];
  }

  const result = schema.safeParse(raw);
  if (!result.success) throw AppError.validation(formatZodError(result.error));
  return result.data;
}

/** Best-effort client IP for rate limiting. Never stored raw. */
export function clientIp(request: Request): string | null {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0]?.trim() ?? null;
  return request.headers.get('x-real-ip');
}

/**
 * Result shape for server actions.
 *
 * Actions return this rather than throwing, so a form can render a field error
 * without an error boundary swallowing the page.
 */
export type ActionResult<T = void> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string; fieldErrors?: Record<string, string[]> };

export function actionOk<T>(data: T): ActionResult<T> {
  return { ok: true, data };
}

export function actionFail(error: unknown): ActionResult<never> {
  const appError = normalise(error);

  if (appError.status >= 500) {
    // eslint-disable-next-line no-console
    console.error('[action]', appError.code, appError.internal ?? appError.message, appError.cause ?? '');
  }

  return {
    ok: false,
    error: appError.message,
    code: appError.code,
    fieldErrors: appError.details,
  };
}

/** Wraps a server action so it always resolves to an ActionResult. */
export async function runAction<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return actionOk(await fn());
  } catch (error) {
    return actionFail(error);
  }
}
