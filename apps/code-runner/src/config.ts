import { envBoolean, envNumber, loadRootEnv, optionalEnv, requireEnv } from '@playground/shared/env';

loadRootEnv();

/**
 * Sandbox runner configuration (§25).
 *
 * Every limit here exists because the workload is untrusted: no network, a
 * read-only filesystem, hard memory/CPU/process/time ceilings, truncated
 * output, and a bounded number of concurrent runs. `disabled` fails every
 * request with a clear error rather than pretending to run anything.
 */
export const config = {
  port: envNumber('CODE_RUNNER_PORT', 3002),
  nodeEnv: optionalEnv('NODE_ENV', 'development'),

  driver: optionalEnv('RUNNER_DRIVER', 'docker') as 'docker' | 'disabled',
  secret: process.env.CODE_RUNNER_SECRET ?? '',

  timeoutMs: envNumber('RUNNER_TIMEOUT_MS', 10_000),
  memoryMb: envNumber('RUNNER_MEMORY_MB', 256),
  /** CPU share in nanoseconds; 250_000_000 ≈ 0.25 cores (docker NanoCpus). */
  nanoCpus: envNumber('RUNNER_CPU_QUOTA', 250_000_000),
  pidsLimit: envNumber('RUNNER_PIDS_LIMIT', 64),
  networkMode: optionalEnv('RUNNER_NETWORK', 'none'),
  maxOutputBytes: envNumber('RUNNER_MAX_OUTPUT_BYTES', 65_536),
  maxConcurrent: envNumber('RUNNER_MAX_CONCURRENT', 4),

  logPretty: envBoolean('LOG_PRETTY', true),
} as const;

export function assertConfig(): void {
  if (config.driver === 'disabled') return;

  if (config.secret.length < 16) {
    throw new Error('CODE_RUNNER_SECRET must be at least 16 characters');
  }
  if (config.timeoutMs < 500) {
    throw new Error('RUNNER_TIMEOUT_MS below 500ms is not a usable ceiling');
  }
}
