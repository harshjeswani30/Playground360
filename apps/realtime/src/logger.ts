import { redact } from '@playground/shared';
import { config } from './config.js';

/**
 * Structured logging (§58).
 *
 * JSON lines in production so a log aggregator can parse them; a compact,
 * coloured form in development so the terminal stays readable. Sensitive keys
 * are redacted before anything is written.
 */

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 } as const;
export type LogLevel = keyof typeof LEVELS;

const threshold = LEVELS[(config.logLevel as LogLevel) in LEVELS ? (config.logLevel as LogLevel) : 'info'];

const COLORS: Record<LogLevel, string> = {
  debug: '\u001b[90m',
  info: '\u001b[36m',
  warn: '\u001b[33m',
  error: '\u001b[31m',
};
const RESET = '\u001b[0m';

function write(level: LogLevel, message: string, context?: Record<string, unknown>): void {
  if (LEVELS[level] < threshold) return;

  const safeContext = context ? (redact(context) as Record<string, unknown>) : undefined;

  if (config.logPretty && !config.isProduction) {
    const time = new Date().toISOString().slice(11, 23);
    const suffix = safeContext && Object.keys(safeContext).length > 0 ? ` ${JSON.stringify(safeContext)}` : '';
    // eslint-disable-next-line no-console
    console.log(`${COLORS[level]}${time} ${level.toUpperCase().padEnd(5)}${RESET} ${message}${suffix}`);
    return;
  }

  // eslint-disable-next-line no-console
  console.log(
    JSON.stringify({
      level,
      time: new Date().toISOString(),
      service: 'realtime',
      message,
      ...safeContext,
    }),
  );
}

export const logger = {
  debug: (message: string, context?: Record<string, unknown>) => write('debug', message, context),
  info: (message: string, context?: Record<string, unknown>) => write('info', message, context),
  warn: (message: string, context?: Record<string, unknown>) => write('warn', message, context),
  error: (message: string, error?: unknown, context?: Record<string, unknown>) => {
    const details =
      error instanceof Error
        ? { error: error.message, stack: config.isProduction ? undefined : error.stack }
        : error !== undefined
          ? { error: String(error) }
          : {};
    write('error', message, { ...details, ...context });
  },
  child: (bindings: Record<string, unknown>) => ({
    debug: (message: string, context?: Record<string, unknown>) => write('debug', message, { ...bindings, ...context }),
    info: (message: string, context?: Record<string, unknown>) => write('info', message, { ...bindings, ...context }),
    warn: (message: string, context?: Record<string, unknown>) => write('warn', message, { ...bindings, ...context }),
    error: (message: string, error?: unknown, context?: Record<string, unknown>) =>
      logger.error(message, error, { ...bindings, ...context }),
  }),
};

export type Logger = typeof logger;
