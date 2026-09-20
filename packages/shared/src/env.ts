import path from 'node:path';
import fs from 'node:fs';

/**
 * Loads the repository-root `.env` into `process.env`.
 *
 * Every service in the monorepo reads the same environment file, but each runs
 * from its own package directory, so a bare `dotenv.config()` would miss it.
 * Walking up to the workspace root keeps one source of truth for configuration
 * instead of four drifting copies.
 *
 * Existing values always win, so a real environment (CI, container, hosting
 * platform) is never overwritten by a checked-in development file.
 */

let loaded = false;

function findRepoRoot(startDir: string): string | null {
  let current = startDir;
  for (let depth = 0; depth < 8; depth += 1) {
    if (fs.existsSync(path.join(current, 'pnpm-workspace.yaml'))) return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

/** Minimal `.env` parser: `KEY=value`, `#` comments, optional quotes. */
function parseEnvFile(contents: string): Record<string, string> {
  const result: Record<string, string> = {};

  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;

    const separator = line.indexOf('=');
    if (separator === -1) continue;

    const key = line.slice(0, separator).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    let value = line.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }

  return result;
}

export function loadRootEnv(options: { cwd?: string; force?: boolean } = {}): void {
  if (loaded && !options.force) return;
  loaded = true;

  const root = findRepoRoot(options.cwd ?? process.cwd());
  if (!root) return;

  // `.env.local` overrides `.env`, matching the convention most tooling uses.
  for (const fileName of ['.env', '.env.local']) {
    const filePath = path.join(root, fileName);
    if (!fs.existsSync(filePath)) continue;

    const parsed = parseEnvFile(fs.readFileSync(filePath, 'utf8'));
    for (const [key, value] of Object.entries(parsed)) {
      if (fileName === '.env.local' || process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  }
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(
      `Missing required environment variable ${name}. Copy .env.example to .env and fill it in.`,
    );
  }
  return value;
}

export function optionalEnv(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value === '' ? fallback : value;
}

export function envNumber(name: string, fallback: number): number {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function envBoolean(name: string, fallback: boolean): boolean {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  return value === 'true' || value === '1' || value === 'yes';
}

export function envList(name: string, fallback: string[] = []): string[] {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  return value.split(',').map((item) => item.trim()).filter(Boolean);
}
