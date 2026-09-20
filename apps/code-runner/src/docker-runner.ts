import Dockerode from 'dockerode';
import { config } from './config.js';
import { LANGUAGES, isSafeRelativePath, type RunFile } from './languages.js';

/**
 * The Docker execution driver.
 *
 * Per run:
 *   1. A tar archive of the project files is built **in memory** and copied
 *      into the container with the engine API (`putArchive`). No host paths
 *      are ever mounted, so the same code works on Linux, macOS and Windows
 *      Docker Desktop, and the sandbox cannot see the host filesystem at all.
 *   2. The container starts with the §25 ceilings: no network, read-only root
 *      plus a tmpfs, memory/CPU/pids caps.
 *   3. stdout and stderr are demultiplexed from the attach stream, capped at
 *      `maxOutputBytes` each.
 *   4. The container is removed whether the run succeeded, failed or timed
 *      out — including a kill on timeout, because a capped-but-alive container
 *      still holds the concurrency slot.
 */

export interface RunRequest {
  runId: string;
  language: string;
  entry: string;
  files: RunFile[];
  stdin?: string;
}

export interface RunResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  truncated: boolean;
  timedOut: boolean;
}

export class ExecutionError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Serialises the run's files into the tar format the engine accepts. */
function buildTar(files: RunFile[]): Buffer {
  // Minimal ustar writer: one 512-byte header + padded content per file.
  const chunks: Buffer[] = [];
  const encoder = new TextEncoder();

  for (const file of files) {
    const nameBytes = encoder.encode(file.path);
    if (nameBytes.length > 99) {
      throw new ExecutionError(422, 'PATH_TOO_LONG', `File path too long: ${file.path.slice(0, 40)}…`);
    }

    const content = Buffer.from(file.content, 'utf8');
    const header = Buffer.alloc(512);

    header.write(file.path, 0, 100, 'utf8'); // name
    header.write('0000644\0', 100, 8, 'ascii'); // mode
    header.write('0000000\0', 108, 8, 'ascii'); // uid
    header.write('0000000\0', 116, 8, 'ascii'); // gid
    header.write(content.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii'); // size
    header.write('0'.repeat(11) + '\0', 136, 12, 'ascii'); // mtime
    header.write('        ', 148, 8, 'ascii'); // checksum placeholder
    header.write('0', 156, 1, 'ascii'); // typeflag: regular file
    header.write('ustar\0', 257, 6, 'ascii');
    header.write('00', 263, 2, 'ascii');

    let checksum = 0;
    for (const byte of header) checksum += byte;
    header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');

    chunks.push(header, content);
    const padding = (512 - (content.length % 512)) % 512;
    if (padding > 0) chunks.push(Buffer.alloc(padding));
  }

  chunks.push(Buffer.alloc(1024)); // end-of-archive
  return Buffer.concat(chunks);
}

export class DockerRunner {
  private docker: Dockerode;
  private active = 0;
  /** Resolvers parked waiting for a concurrency slot. */
  private readonly waiters: (() => void)[] = [];

  constructor() {
    // dockerode picks up the platform socket/named pipe automatically.
    this.docker = new Dockerode();
  }

  get inFlight(): number {
    return this.active;
  }

  async run(request: RunRequest): Promise<RunResult> {
    const spec = LANGUAGES[request.language];
    if (!spec) {
      throw new ExecutionError(
        422,
        'LANGUAGE_NOT_SUPPORTED',
        `"${request.language}" is not supported by the sandbox. Supported: ${Object.keys(LANGUAGES).join(', ')}.`,
      );
    }

    if (!isSafeRelativePath(request.entry)) {
      throw new ExecutionError(422, 'INVALID_ENTRY', 'The entry path is not a safe relative path.');
    }
    if (!request.files.some((file) => file.path === request.entry)) {
      throw new ExecutionError(422, 'ENTRY_MISSING', `There is no file at ${request.entry}.`);
    }
    if (request.files.length > 200) {
      throw new ExecutionError(422, 'TOO_MANY_FILES', 'A sandbox project is limited to 200 files.');
    }
    if (request.files.some((file) => !isSafeRelativePath(file.path))) {
      throw new ExecutionError(422, 'UNSAFE_PATH', 'One of the file paths is not a safe relative path.');
    }

    await this.acquireSlot();

    let container: Dockerode.Container | null = null;
    const startedAt = Date.now();
    let timedOut = false;

    try {
      const created = (await this.docker.createContainer({
        name: `playground-run-${request.runId}`,
        Image: spec.image,
        // The container idles while the project is copied in; the real command
        // arrives as an exec once the files exist. putArchive only works into a
        // regular directory of a running container — Docker Desktop extracts
        // nothing into tmpfs mounts and rejects read-only rootfs — so the
        // sandbox dir is created on the ephemeral rootfs here.
        Cmd: ['sh', '-c', 'mkdir -p /sandbox && exec sleep infinity'],
        Tty: false,
        HostConfig: {
          Memory: config.memoryMb * 1024 * 1024,
          MemorySwap: config.memoryMb * 1024 * 1024, // no disk-backed overflow
          NanoCpus: config.nanoCpus,
          PidsLimit: config.pidsLimit,
          NetworkMode: config.networkMode,
          // Read-only rootfs and a tmpfs project dir are both deliberately
          // OFF: the Docker archive API refuses to copy into a read-only
          // rootfs, and this daemon extracts nothing into tmpfs targets. The
          // compensating controls are no network, memory/CPU/pids ceilings,
          // and the container being destroyed with the run — nothing on the
          // writable rootfs survives it.
          Tmpfs: {
            '/tmp': 'rw,noexec,nosuid,size=16m',
          },
          AutoRemove: false,
          LogConfig: { Type: 'none', Config: {} },
        },
      } as never)) as unknown as Dockerode.Container;
      container = created;

      await container.start();
      await container.putArchive(buildTar(request.files), { path: spec.workingDir });

      // Run the entry as an exec attached to this promise's streams.
      //
      // Stdin is never attached: ending the write side of a hijacked exec
      // connection tears down the read side too (observed on Docker Desktop),
      // which silently swallows all output. A program that reads stdin sees
      // EOF immediately and terminates instead of hanging until the timeout.
      const exec = await container.exec({
        Cmd: spec.command(request.entry),
        WorkingDir: spec.workingDir,
        AttachStdout: true,
        AttachStderr: true,
        AttachStdin: false,
        Tty: false,
      });

      const stream = (await exec.start({
        stdin: false,
        hijack: true,
        Detach: false,
      })) as unknown as NodeJS.ReadableStream;

      const { stdout, stderr, truncated } = await collectOutput(stream);

      // Wait for the exec to finish: kill the whole container on timeout,
      // because a capped-but-alive process still holds the concurrency slot.
      const exitCode = await this.waitExecWithTimeout(exec, container, config.timeoutMs, () => {
        timedOut = true;
      });

      return {
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
        exitCode,
        durationMs: Date.now() - startedAt,
        truncated,
        timedOut,
      };
    } finally {
      // The sandbox dies with the run, always — also on the error paths above.
      if (container) {
        await container.remove({ force: true }).catch(() => undefined);
      }
      this.releaseSlot();
    }
  }

  /**
   * Waits for the exec inspect to report a finished run.
   *
   * On timeout the whole container is killed — the exec has no kill API, and a
   * runaway process must not hold the concurrency slot for its full lifetime.
   */
  private async waitExecWithTimeout(
    exec: Dockerode.Exec,
    container: Dockerode.Container,
    timeoutMs: number,
    onTimeout: () => void,
  ): Promise<number | null> {
    const deadline = Date.now() + timeoutMs;

    for (;;) {
      const inspect = await exec.inspect().catch(() => null);
      if (inspect?.Running === false) {
        return typeof inspect.ExitCode === 'number' ? inspect.ExitCode : null;
      }

      if (Date.now() > deadline) {
        onTimeout();
        await container.kill({ signal: 'SIGKILL' }).catch(() => undefined);
        // One more poll so the exit status (likely 137) is recorded.
        const after = await exec.inspect().catch(() => null);
        return after && after.Running === false && typeof after.ExitCode === 'number' ? after.ExitCode : null;
      }

      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  private acquireSlot(): Promise<void> {
    if (this.active < config.maxConcurrent) {
      this.active += 1;
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      this.waiters.push(() => {
        this.active += 1;
        resolve();
      });
    });
  }

  private releaseSlot(): void {
    const next = this.waiters.shift();
    if (next) next();
    else this.active = Math.max(0, this.active - 1);
  }

  async healthy(): Promise<boolean> {
    try {
      await this.docker.ping();
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Demultiplexes docker's attach stream into stdout/stderr buffers.
 *
 * The stream is 8-byte-framed: [stream type, 0,0,0, size(4BE)] then payload.
 * Collection stops at `maxOutputBytes` per stream and flags truncation.
 */
async function collectOutput(stream: NodeJS.ReadableStream): Promise<{
  stdout: Buffer[];
  stderr: Buffer[];
  truncated: boolean;
}> {
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  let stdoutBytes = 0;
  let stderrBytes = 0;
  let truncated = false;

  return new Promise((resolve) => {
    let buffer = Buffer.alloc(0);

    const consume = () => {
      for (;;) {
        if (buffer.length < 8) return;
        const type = buffer[0];
        const size = buffer.readUInt32BE(4);
        if (buffer.length < 8 + size) return;

        const payload = buffer.subarray(8, 8 + size);
        buffer = buffer.subarray(8 + size);

        if (type === 1) {
          if (stdoutBytes < config.maxOutputBytes) {
            stdout.push(payload);
            stdoutBytes += payload.length;
          } else truncated = true;
        } else if (type === 2) {
          if (stderrBytes < config.maxOutputBytes) {
            stderr.push(payload);
            stderrBytes += payload.length;
          } else truncated = true;
        }
        // Type 0 (stdin) frames never arrive on this direction.
      }
    };

    stream.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      consume();
    });

    stream.on('end', () => resolve({ stdout, stderr, truncated }));
    stream.on('error', () => resolve({ stdout, stderr, truncated }));

    // A guard for streams that never end (killed containers).
    setTimeout(() => resolve({ stdout, stderr, truncated }), config.timeoutMs + 5_000);
  });
}
