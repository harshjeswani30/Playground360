import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { config, assertConfig } from './config.js';
import { ExecutionError, DockerRunner } from './docker-runner.js';
import { SUPPORTED_LANGUAGES } from './languages.js';

/**
 * The code-runner service (§25).
 *
 * A tiny authenticated HTTP surface: one endpoint, one job. The web app's
 * server action forwards sandboxed run requests here; this service is the only
 * place user code is ever executed, and it executes it inside a container with
 * no network, a read-only filesystem and hard resource ceilings.
 *
 * Auth is a shared secret in the Authorization header — the runner is meant to
 * live on an internal network/port, not the public internet.
 */

assertConfig();

const runner = config.driver === 'docker' ? new DockerRunner() : null;

interface RunBody {
  runId?: unknown;
  language?: unknown;
  entry?: unknown;
  files?: unknown;
  stdin?: unknown;
}

function send(response: ServerResponse, status: number, body: Record<string, unknown>): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
  });
  response.end(payload);
}

function readBody(request: IncomingMessage, limitBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];

    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limitBytes) {
        reject(new ExecutionError(413, 'PAYLOAD_TOO_LARGE', 'The project is too large to run.'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', () => reject(new ExecutionError(400, 'READ_FAILED', 'Could not read the request body.')));
  });
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', `http://localhost:${config.port}`);

  if (url.pathname === '/health') {
    const dockerHealthy = runner ? await runner.healthy() : false;
    const ok = config.driver === 'disabled' || dockerHealthy;
    send(response, ok ? 200 : 503, {
      status: ok ? 'ok' : 'degraded',
      driver: config.driver,
      docker: dockerHealthy,
      inFlight: runner?.inFlight ?? 0,
      languages: SUPPORTED_LANGUAGES,
    });
    return;
  }

  if (url.pathname !== '/run') {
    send(response, 404, { error: { code: 'NOT_FOUND', message: 'Unknown route.' } });
    return;
  }

  if (request.method !== 'POST') {
    send(response, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST.' } });
    return;
  }

  // Auth: constant-time-ish comparison of the bearer token.
  const authorization = request.headers.authorization ?? '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (token.length !== config.secret.length || token !== config.secret) {
    send(response, 401, { error: { code: 'UNAUTHENTICATED', message: 'Invalid runner credentials.' } });
    return;
  }

  if (config.driver === 'disabled' || !runner) {
    send(response, 503, {
      error: {
        code: 'RUNNER_DISABLED',
        message: 'Code execution is disabled on this deployment (RUNNER_DRIVER=disabled).',
      },
    });
    return;
  }

  try {
    const raw = await readBody(request, 8 * 1024 * 1024);
    let body: RunBody;
    try {
      body = JSON.parse(raw) as RunBody;
    } catch {
      throw new ExecutionError(400, 'BAD_JSON', 'The request body must be JSON.');
    }

    const runId = typeof body.runId === 'string' ? body.runId : '';
    const language = typeof body.language === 'string' ? body.language : '';
    const entry = typeof body.entry === 'string' ? body.entry : '';
    const stdin = typeof body.stdin === 'string' ? body.stdin : undefined;

    if (!Array.isArray(body.files) || body.files.length === 0) {
      throw new ExecutionError(422, 'NO_FILES', 'The run needs at least one file.');
    }

    const files = body.files.map((file) => {
      if (typeof file !== 'object' || file === null) {
        throw new ExecutionError(422, 'BAD_FILE', 'Each file must be an object.');
      }
      const record = file as Record<string, unknown>;
      if (typeof record.path !== 'string' || typeof record.content !== 'string') {
        throw new ExecutionError(422, 'BAD_FILE', 'Each file needs a path and content.');
      }
      return { path: record.path, content: record.content };
    });

    const result = await runner.run({ runId, language, entry, files, stdin });

    send(response, 200, {
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      truncated: result.truncated,
      timedOut: result.timedOut,
    });
  } catch (error) {
    if (error instanceof ExecutionError) {
      send(response, error.status, { error: { code: error.code, message: error.message } });
      return;
    }
    // Unknown errors are logged with detail but returned as a generic 500.
    // eslint-disable-next-line no-console
    console.error('[runner] internal error', error instanceof Error ? `${error.name}: ${error.message}` : String(error));
    send(response, 500, {
      error: { code: 'INTERNAL', message: 'The run failed inside the sandbox infrastructure.' },
    });
  }
});

server.listen(config.port, () => {
  // eslint-disable-next-line no-console
  console.log(
    `[code-runner] listening on :${config.port} (driver=${config.driver}, languages=${SUPPORTED_LANGUAGES.join(',')})`,
  );
});

async function shutdown(signal: string): Promise<void> {
  // eslint-disable-next-line no-console
  console.log(`[code-runner] shutting down (${signal})`);
  server.close();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
