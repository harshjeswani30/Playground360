/**
 * Language definitions for the sandbox.
 *
 * A language maps to a container image and a command that runs one entry file.
 * TypeScript runs through Node's native type stripping (Node ≥ 22.6), which
 * covers the teaching/editor use case honestly: no separate compile step, and
 * unsupported TS features surface as plain runtime errors.
 *
 * Languages without an entry here fail with a clear "not supported" answer
 * rather than a generic error (§66 — mark unfinished things honestly).
 */

export interface RunFile {
  path: string;
  content: string;
}

export interface LanguageSpec {
  image: string;
  /** Builds the container command. */
  command: (entry: string) => string[];
  workingDir: string;
}

const SANDBOX_DIR = '/sandbox';

export const LANGUAGES: Record<string, LanguageSpec> = {
  javascript: {
    image: 'node:22-alpine',
    command: (entry) => ['node', entry],
    workingDir: SANDBOX_DIR,
  },
  typescript: {
    image: 'node:22-alpine',
    command: (entry) => ['node', '--experimental-strip-types', '--no-warnings', entry],
    workingDir: SANDBOX_DIR,
  },
  python: {
    image: 'python:3.12-alpine',
    command: (entry) => ['python3', '-I', entry],
    workingDir: SANDBOX_DIR,
  },
  /**
   * SQL runs the script through Python's stdlib sqlite3 against a throwaway
   * in-memory database and prints the rows — a real, honest execution path
   * with no extra image. The script path arrives as argv (not stdin), because
   * the runner never attaches stdin to an exec.
   */
  sql: {
    image: 'python:3.12-alpine',
    command: (entry) => ['python3', '-I', '-c', SQL_DRIVER, entry],
    workingDir: SANDBOX_DIR,
  },
};

/** The languages this build of the runner actually supports. */
export const SUPPORTED_LANGUAGES = Object.keys(LANGUAGES);

/**
 * The SQL driver reads the entry script from stdin and executes each
 * statement, printing a compact table of rows for queries.
 */
const SQL_DRIVER = `
import sqlite3, sys

script = open(sys.argv[1], encoding='utf-8').read()
conn = sqlite3.connect(':memory:')
conn.row_factory = sqlite3.Row
cur = conn.cursor()

statements = [s.strip() for s in script.split(';') if s.strip()]
for statement in statements:
    cur.execute(statement)
    if cur.description:
        rows = cur.fetchall()
        if rows:
            print('\\t'.join(d[0] for d in cur.description))
            for row in rows:
                print('\\t'.join('' if v is None else str(v) for v in row))
            print(f'({len(rows)} rows)')
conn.commit()
`;

/** Path safety: the entry must be a plain relative path inside the sandbox. */
export function isSafeRelativePath(path: string): boolean {
  if (path === '' || path.startsWith('/') || path.includes('..') || path.includes('\\')) {
    return false;
  }
  if (path.split('/').some((segment) => segment === '' || segment === '.')) {
    return false;
  }
  return true;
}
