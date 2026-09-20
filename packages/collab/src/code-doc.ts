import * as Y from 'yjs';
import { between, last as lastIndex } from '@playground/shared';

/**
 * The code-project CRDT document.
 *
 * Layout:
 *   files       : Y.Map<string, Y.Map<any>>   file metadata keyed by file id
 *   text:<id>   : Y.Text                     the file's content
 *
 * File *text* is a `Y.Text`, not a string: character-level merging is what
 * makes two developers typing in the same function produce a sane result, and
 * it is what `y-codemirror.next` binds to for live cursors inside the editor.
 *
 * File *metadata* is a keyed map so creating, renaming and deleting files are
 * independent operations that do not conflict with each other.
 */

export const CODE_FILES_KEY = 'files';

export function getFiles(doc: Y.Doc): Y.Map<Y.Map<unknown>> {
  return doc.getMap<Y.Map<unknown>>(CODE_FILES_KEY);
}

export function getFileText(doc: Y.Doc, fileId: string): Y.Text {
  return doc.getText(`text:${fileId}`);
}

export interface CodeFileMeta {
  id: string;
  path: string;
  language: string;
  /** Fractional index, so reordering the tree never renumbers siblings. */
  order: string;
  createdBy: string;
  createdAt: number;
  updatedBy: string;
  updatedAt: number;
  deleted?: boolean;
}

export const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  java: 'java',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'css',
  sql: 'sql',
  json: 'json',
  md: 'markdown',
  txt: 'plaintext',
};

export function languageForPath(path: string): string {
  const extension = path.split('.').pop()?.toLowerCase() ?? '';
  return LANGUAGE_BY_EXTENSION[extension] ?? 'plaintext';
}

export function listFiles(doc: Y.Doc, options: { includeDeleted?: boolean } = {}): CodeFileMeta[] {
  const files: CodeFileMeta[] = [];
  getFiles(doc).forEach((entry) => {
    const meta = entry.toJSON() as CodeFileMeta;
    if (!meta.id) return;
    if (!options.includeDeleted && meta.deleted) return;
    files.push(meta);
  });
  return files.sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
}

export function findFileByPath(doc: Y.Doc, path: string): CodeFileMeta | null {
  const normalised = normalisePath(path);
  return listFiles(doc).find((file) => file.path === normalised) ?? null;
}

/**
 * Normalises a project-relative path.
 *
 * Rejects traversal and absolute paths outright — the same string is later used
 * as a filename inside the execution sandbox, so it must never be able to
 * escape the project directory (§25).
 */
export function normalisePath(path: string): string {
  const cleaned = path.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+/g, '/');
  if (cleaned === '' || cleaned.split('/').some((segment) => segment === '..' || segment === '.')) {
    throw new Error(`Invalid file path: ${path}`);
  }
  return cleaned;
}

export function createFile(
  doc: Y.Doc,
  input: { id: string; path: string; content?: string; language?: string; userId: string },
  origin: unknown = 'local',
): CodeFileMeta {
  const path = normalisePath(input.path);
  if (findFileByPath(doc, path)) {
    throw new Error(`A file already exists at ${path}`);
  }

  const now = Date.now();
  const orders = listFiles(doc, { includeDeleted: true }).map((file) => file.order);

  const meta: CodeFileMeta = {
    id: input.id,
    path,
    language: input.language ?? languageForPath(path),
    order: lastIndex(orders),
    createdBy: input.userId,
    createdAt: now,
    updatedBy: input.userId,
    updatedAt: now,
    deleted: false,
  };

  doc.transact(() => {
    const entry = new Y.Map<unknown>();
    for (const [key, value] of Object.entries(meta)) entry.set(key, value);
    getFiles(doc).set(input.id, entry);

    if (input.content) getFileText(doc, input.id).insert(0, input.content);
  }, origin);

  return meta;
}

export function renameFile(
  doc: Y.Doc,
  fileId: string,
  newPath: string,
  userId: string,
  origin: unknown = 'local',
): boolean {
  const path = normalisePath(newPath);
  const entry = getFiles(doc).get(fileId);
  if (!entry) return false;

  const existing = findFileByPath(doc, path);
  if (existing && existing.id !== fileId) {
    throw new Error(`A file already exists at ${path}`);
  }

  doc.transact(() => {
    entry.set('path', path);
    entry.set('language', languageForPath(path));
    entry.set('updatedBy', userId);
    entry.set('updatedAt', Date.now());
  }, origin);

  return true;
}

export function deleteFile(
  doc: Y.Doc,
  fileId: string,
  userId: string,
  origin: unknown = 'local',
): boolean {
  const entry = getFiles(doc).get(fileId);
  if (!entry) return false;

  doc.transact(() => {
    entry.set('deleted', true);
    entry.set('updatedBy', userId);
    entry.set('updatedAt', Date.now());
  }, origin);

  return true;
}

export function restoreFile(doc: Y.Doc, fileId: string, userId: string, origin: unknown = 'local'): boolean {
  const entry = getFiles(doc).get(fileId);
  if (!entry) return false;

  doc.transact(() => {
    entry.set('deleted', false);
    entry.set('updatedBy', userId);
    entry.set('updatedAt', Date.now());
  }, origin);

  return true;
}

export function moveFile(
  doc: Y.Doc,
  fileId: string,
  afterFileId: string | null,
  origin: unknown = 'local',
): boolean {
  const entry = getFiles(doc).get(fileId);
  if (!entry) return false;

  const files = listFiles(doc).filter((file) => file.id !== fileId);

  let lower: string | null = null;
  let upper: string | null = null;

  if (afterFileId === null) {
    upper = files[0]?.order ?? null;
  } else {
    const index = files.findIndex((file) => file.id === afterFileId);
    if (index === -1) return false;
    lower = files[index]!.order;
    upper = files[index + 1]?.order ?? null;
  }

  doc.transact(() => entry.set('order', between(lower, upper)), origin);
  return true;
}

export function readFileContent(doc: Y.Doc, fileId: string): string {
  return getFileText(doc, fileId).toString();
}

/**
 * Replaces a file's whole content.
 *
 * Computes a minimal common prefix/suffix diff instead of delete-all +
 * insert-all: a full replacement would destroy every collaborator's cursor
 * position and produce a needlessly large CRDT update.
 */
export function replaceFileContent(
  doc: Y.Doc,
  fileId: string,
  content: string,
  origin: unknown = 'local',
): void {
  const text = getFileText(doc, fileId);
  const current = text.toString();
  if (current === content) return;

  let prefix = 0;
  const minLength = Math.min(current.length, content.length);
  while (prefix < minLength && current[prefix] === content[prefix]) prefix += 1;

  let suffix = 0;
  while (
    suffix < minLength - prefix &&
    current[current.length - 1 - suffix] === content[content.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const deleteLength = current.length - prefix - suffix;
  const insertText = content.slice(prefix, content.length - suffix);

  doc.transact(() => {
    if (deleteLength > 0) text.delete(prefix, deleteLength);
    if (insertText.length > 0) text.insert(prefix, insertText);
  }, origin);
}

/** Flat snapshot of the project, used by the sandbox and by exports. */
export function exportProject(doc: Y.Doc): { path: string; content: string; language: string }[] {
  return listFiles(doc).map((file) => ({
    path: file.path,
    content: readFileContent(doc, file.id),
    language: file.language,
  }));
}

// ---------------------------------------------------------------------------
// Starter templates
// ---------------------------------------------------------------------------

export interface TemplateFile {
  path: string;
  content: string;
}

export interface Template {
  language: string;
  entryPath: string;
  files: TemplateFile[];
}

export const TEMPLATES: Record<string, Template> = {
  blank: {
    language: 'plaintext',
    entryPath: 'notes.txt',
    files: [{ path: 'notes.txt', content: '' }],
  },
  node: {
    language: 'javascript',
    entryPath: 'index.js',
    files: [
      {
        path: 'index.js',
        content: `// Runs in an isolated sandbox: no network, read-only filesystem.\nfunction main() {\n  console.log('Hello from the playground');\n}\n\nmain();\n`,
      },
    ],
  },
  python: {
    language: 'python',
    entryPath: 'main.py',
    files: [
      {
        path: 'main.py',
        content: `def main() -> None:\n    print("Hello from the playground")\n\n\nif __name__ == "__main__":\n    main()\n`,
      },
    ],
  },
  web: {
    language: 'html',
    entryPath: 'index.html',
    files: [
      {
        path: 'index.html',
        content: `<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8" />\n    <title>Playground</title>\n    <link rel="stylesheet" href="styles.css" />\n  </head>\n  <body>\n    <h1>Hello</h1>\n    <script src="app.js"></script>\n  </body>\n</html>\n`,
      },
      { path: 'styles.css', content: `body {\n  font-family: system-ui, sans-serif;\n  margin: 2rem;\n}\n` },
      { path: 'app.js', content: `console.log('ready');\n` },
    ],
  },
  java: {
    language: 'java',
    entryPath: 'Main.java',
    files: [
      {
        path: 'Main.java',
        content: `public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello from the playground");\n    }\n}\n`,
      },
    ],
  },
  cpp: {
    language: 'cpp',
    entryPath: 'main.cpp',
    files: [
      {
        path: 'main.cpp',
        content: `#include <iostream>\n\nint main() {\n    std::cout << "Hello from the playground" << std::endl;\n    return 0;\n}\n`,
      },
    ],
  },
  sql: {
    language: 'sql',
    entryPath: 'query.sql',
    files: [
      {
        path: 'query.sql',
        content: `-- Scratch SQL. Execution runs against a disposable SQLite database.\nCREATE TABLE students (id INTEGER PRIMARY KEY, name TEXT, score INTEGER);\n\nINSERT INTO students (name, score) VALUES ('Rahul', 88), ('Priya', 94), ('Aman', 76);\n\nSELECT name, score FROM students ORDER BY score DESC;\n`,
      },
    ],
  },
};

export function applyTemplate(
  doc: Y.Doc,
  templateName: string,
  makeId: () => string,
  userId: string,
  origin: unknown = 'local',
): Template {
  const template = TEMPLATES[templateName] ?? TEMPLATES.blank!;
  doc.transact(() => {
    for (const file of template.files) {
      createFile(doc, { id: makeId(), path: file.path, content: file.content, userId }, origin);
    }
  }, origin);
  return template;
}
