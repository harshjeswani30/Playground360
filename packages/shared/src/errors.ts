/**
 * Application error taxonomy.
 *
 * Every error that can reach an HTTP boundary carries a stable machine code, a
 * safe user-facing message, and an HTTP status. Internal details live in
 * `cause`/`internal` and are logged but never serialised to a client — §57 of
 * the product spec ("never show raw stack traces to users").
 */

export const ERROR_CODE = {
  BAD_REQUEST: 'BAD_REQUEST',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  GONE: 'GONE',
  RATE_LIMITED: 'RATE_LIMITED',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  UNSUPPORTED_MEDIA_TYPE: 'UNSUPPORTED_MEDIA_TYPE',
  DEPENDENCY_UNAVAILABLE: 'DEPENDENCY_UNAVAILABLE',
  NOT_IMPLEMENTED: 'NOT_IMPLEMENTED',
  INTERNAL: 'INTERNAL',
} as const;

export type ErrorCode = (typeof ERROR_CODE)[keyof typeof ERROR_CODE];

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  VALIDATION_FAILED: 422,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  GONE: 410,
  RATE_LIMITED: 429,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  DEPENDENCY_UNAVAILABLE: 503,
  NOT_IMPLEMENTED: 501,
  INTERNAL: 500,
};

const SAFE_MESSAGE_BY_CODE: Record<ErrorCode, string> = {
  BAD_REQUEST: 'That request could not be processed.',
  VALIDATION_FAILED: 'Some of the submitted values are not valid.',
  UNAUTHENTICATED: 'Please sign in to continue.',
  FORBIDDEN: 'You do not have permission to do that.',
  NOT_FOUND: 'We could not find what you were looking for.',
  CONFLICT: 'That change conflicts with the current state.',
  GONE: 'That link or resource is no longer available.',
  RATE_LIMITED: 'Too many requests. Please slow down and try again shortly.',
  PAYLOAD_TOO_LARGE: 'That file or payload is too large.',
  UNSUPPORTED_MEDIA_TYPE: 'That file type is not supported.',
  DEPENDENCY_UNAVAILABLE: 'A required service is temporarily unavailable.',
  NOT_IMPLEMENTED: 'That capability is not available yet.',
  INTERNAL: 'Something went wrong on our side. The team has been notified.',
};

export interface AppErrorOptions {
  /** Message safe to render to an end user. Defaults to the code's message. */
  message?: string;
  /** Field-level validation details, safe to return. */
  details?: Record<string, string[]>;
  /** Machine-readable hint for the client (e.g. `retryAfterSeconds`). */
  meta?: Record<string, unknown>;
  /** Never serialised. Logged only. */
  internal?: string;
  cause?: unknown;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: Record<string, string[]>;
  readonly meta?: Record<string, unknown>;
  readonly internal?: string;
  readonly expose = true;

  constructor(code: ErrorCode, options: AppErrorOptions = {}) {
    super(options.message ?? SAFE_MESSAGE_BY_CODE[code]);
    this.name = 'AppError';
    this.code = code;
    this.status = STATUS_BY_CODE[code];
    this.details = options.details;
    this.meta = options.meta;
    this.internal = options.internal;
    if (options.cause !== undefined) this.cause = options.cause;
    Error.captureStackTrace?.(this, AppError);
  }

  /** Body shape returned to clients. Intentionally omits `internal`/stack. */
  toJSON(): {
    error: { code: ErrorCode; message: string; details?: Record<string, string[]>; meta?: Record<string, unknown> };
  } {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details ? { details: this.details } : {}),
        ...(this.meta ? { meta: this.meta } : {}),
      },
    };
  }

  static badRequest(message?: string, options: AppErrorOptions = {}) {
    return new AppError(ERROR_CODE.BAD_REQUEST, { ...options, message });
  }
  static validation(details: Record<string, string[]>, message?: string) {
    return new AppError(ERROR_CODE.VALIDATION_FAILED, { details, message });
  }
  static unauthenticated(message?: string) {
    return new AppError(ERROR_CODE.UNAUTHENTICATED, { message });
  }
  static forbidden(message?: string, meta?: Record<string, unknown>) {
    return new AppError(ERROR_CODE.FORBIDDEN, { message, meta });
  }
  static notFound(message?: string) {
    return new AppError(ERROR_CODE.NOT_FOUND, { message });
  }
  static conflict(message?: string, meta?: Record<string, unknown>) {
    return new AppError(ERROR_CODE.CONFLICT, { message, meta });
  }
  static gone(message?: string) {
    return new AppError(ERROR_CODE.GONE, { message });
  }
  static rateLimited(retryAfterSeconds: number) {
    return new AppError(ERROR_CODE.RATE_LIMITED, { meta: { retryAfterSeconds } });
  }
  static tooLarge(message?: string, meta?: Record<string, unknown>) {
    return new AppError(ERROR_CODE.PAYLOAD_TOO_LARGE, { message, meta });
  }
  static unsupportedMedia(message?: string) {
    return new AppError(ERROR_CODE.UNSUPPORTED_MEDIA_TYPE, { message });
  }
  static dependencyUnavailable(internal: string, message?: string) {
    return new AppError(ERROR_CODE.DEPENDENCY_UNAVAILABLE, { internal, message });
  }
  static notImplemented(message?: string) {
    return new AppError(ERROR_CODE.NOT_IMPLEMENTED, { message });
  }
  static internal(internal: string, cause?: unknown) {
    return new AppError(ERROR_CODE.INTERNAL, { internal, cause });
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

/**
 * Normalises any thrown value into an AppError. Unknown errors collapse to a
 * generic INTERNAL so implementation details never leak.
 */
export function toAppError(error: unknown): AppError {
  if (isAppError(error)) return error;
  if (error instanceof Error) {
    return AppError.internal(`${error.name}: ${error.message}`, error);
  }
  return AppError.internal(`Non-Error thrown: ${String(error)}`, error);
}
