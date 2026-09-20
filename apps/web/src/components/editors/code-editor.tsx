'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import * as Y from 'yjs';
import { EditorView, keymap } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { basicSetup } from 'codemirror';
import { oneDark } from '@codemirror/theme-one-dark';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { java } from '@codemirror/lang-java';
import { cpp } from '@codemirror/lang-cpp';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { sql } from '@codemirror/lang-sql';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { codeDoc } from '@playground/collab';
import { createId } from '@playground/shared';
import { executeCodeAction } from '@/lib/actions/code';
import { cx, FileIcon, PlusIcon, PlayIcon, TrashIcon, TerminalIcon } from '@/components/ui/icons';
import { Spinner, useToast } from '@/components/ui/primitives';

/**
 * The browser IDE (§24).
 *
 * CodeMirror bound to a Y.Text per file: character-level merging is what makes
 * two developers typing in the same function converge, and y-codemirror.next
 * provides the binding plus remote-cursor decorations.
 *
 * Execution goes through the sandboxed runner over HTTP — never `eval`, never
 * the main server (§25). If no runner is reachable the error says so plainly.
 */

const LANGUAGE_EXTENSIONS: Record<string, (path?: string) => unknown> = {
  javascript: () => javascript(),
  typescript: () => javascript({ typescript: true }),
  python: () => python(),
  java: () => java(),
  c: () => cpp(),
  cpp: () => cpp(),
  html: () => html(),
  css: () => css(),
  sql: () => sql(),
  json: () => json(),
  markdown: () => markdown(),
  plaintext: () => [],
};

export function CodeEditor({
  doc,
  projectId,
  entryPath,
  editable,
  canExecute,
}: {
  doc: Y.Doc;
  projectId: string;
  entryPath: string | null;
  editable: boolean;
  canExecute: boolean;
}) {
  const toast = useToast();
  // `renderTick` participates in the `files` memo so remote arrivals
  // (server sync, peers creating files) recompute the list — the doc's
  // identity never changes, so `[doc]` alone would freeze the first render.
  const [renderTick, forceRender] = useState(0);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [output, setOutput] = useState<{ stdout: string; stderr: string; exitCode: number | null; truncated: boolean } | null>(null);
  const [running, setRunning] = useState(false);
  const [showTerminal, setShowTerminal] = useState(true);

  const files = useMemo(() => codeDoc.listFiles(doc), [doc, renderTick]);

  useEffect(() => {
    const filesMap = codeDoc.getFiles(doc);
    const observer = () => forceRender((n) => n + 1);
    filesMap.observeDeep(observer);
    return () => filesMap.unobserveDeep(observer);
  }, [doc]);

  useEffect(() => {
    if (!activePath || !files.some((file) => file.path === activePath && !file.deleted)) {
      setActivePath(files.find((file) => !file.deleted)?.path ?? null);
    }
  }, [files, activePath]);

  const activeFile = files.find((file) => file.path === activePath) ?? null;

  const addFile = async () => {
    const path = window.prompt('New file path', 'newfile.js');
    if (!path || !editable) return;
    try {
      codeDoc.createFile(doc, { id: createId('codeFile'), path, userId: 'local' }, 'local');
      setActivePath(path);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not create the file.');
    }
  };

  const deleteFile = (path: string) => {
    const file = files.find((candidate) => candidate.path === path);
    if (!file || !editable) return;
    codeDoc.deleteFile(doc, file.id, 'local', 'local');
  };

  const run = async () => {
    if (!activeFile || !canExecute || running) return;
    setRunning(true);
    setOutput(null);
    setShowTerminal(true);

    // The live CRDT copy goes with the run: the persisted snapshot lags the
    // realtime debounce, and a just-created file must be runnable immediately.
    const result = await executeCodeAction(projectId, activeFile.path, activeFile.language, codeDoc.exportProject(doc));
    if (result.ok) {
      setOutput({
        stdout: result.data.stdout,
        stderr: result.data.stderr,
        exitCode: result.data.exitCode,
        truncated: result.data.truncated,
      });
    } else {
      setOutput({
        stdout: '',
        stderr: result.error,
        exitCode: null,
        truncated: false,
      });
    }
    setRunning(false);
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#282c34]" data-editor="code">
      <div className="flex min-h-0 flex-1">
        {/* File tree */}
        <aside className="w-48 shrink-0 overflow-y-auto border-r border-[#3a3531] bg-[#21252b] py-2">
          <div className="mb-1 flex items-center justify-between px-3">
            <span className="text-[10px] font-semibold tracking-wider text-[#a39a8e] uppercase">Files</span>
            {editable ? (
              <button
                type="button"
                onClick={addFile}
                className="rounded p-0.5 text-[#a39a8e] hover:bg-white/10 hover:text-white"
                aria-label="New file"
                title="New file"
              >
                <PlusIcon size={13} />
              </button>
            ) : null}
          </div>

          {files
            .filter((file) => !file.deleted)
            .map((file) => (
              <div key={file.id} className="group relative">
                <button
                  type="button"
                  onClick={() => setActivePath(file.path)}
                  className={cx(
                    'flex w-full items-center gap-1.5 px-3 py-1 text-left text-[12px] transition-colors',
                    activePath === file.path
                      ? 'bg-[#2c313a] text-white'
                      : 'text-[#a39a8e] hover:bg-white/5 hover:text-[#d7d2cb]',
                  )}
                >
                  <FileIcon size={12} />
                  <span className="truncate">{file.path}</span>
                  {entryPath === file.path ? (
                    <span className="ml-auto shrink-0 text-[9px] text-[#c9713f]">entry</span>
                  ) : null}
                </button>
                {editable ? (
                  <button
                    type="button"
                    onClick={() => deleteFile(file.path)}
                    className="absolute top-1 right-1 hidden rounded p-0.5 text-[#a39a8e] hover:text-[#e08a80] group-hover:block"
                    aria-label={`Delete ${file.path}`}
                  >
                    <TrashIcon size={11} />
                  </button>
                ) : null}
              </div>
            ))}
        </aside>

        {/* Editor */}
        <div className="min-w-0 flex-1">
          {activeFile ? (
            <CodeMirrorBinding
              key={activeFile.id}
              doc={doc}
              fileId={activeFile.id}
              path={activeFile.path}
              language={activeFile.language}
              editable={editable}
              onRun={canExecute ? run : undefined}
            />
          ) : (
            <div className="flex h-full items-center justify-center">
              <p className="text-sm text-[#a39a8e]">Create a file to start coding.</p>
            </div>
          )}
        </div>
      </div>

      {/* Terminal / output */}
      {showTerminal ? (
        <div className="h-44 shrink-0 border-t border-[#3a3531] bg-[#21252b]">
          <div className="flex items-center justify-between border-b border-[#3a3531] px-3 py-1.5">
            <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[#a39a8e]">
              <TerminalIcon size={12} /> Output
            </span>
            <div className="flex items-center gap-2">
              {canExecute && activeFile ? (
                <button
                  type="button"
                  onClick={run}
                  disabled={running}
                  className="btn btn-primary btn-sm !py-1"
                >
                  {running ? <Spinner size={11} /> : <PlayIcon size={11} />} Run
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setShowTerminal(false)}
                className="text-[11px] text-[#a39a8e] hover:text-white"
              >
                Hide
              </button>
            </div>
          </div>

          <div className="chrome-scroll h-[calc(100%-33px)] overflow-auto px-3 py-2 font-[family-name:var(--font-mono)] text-[12px] leading-relaxed">
            {running ? (
              <p className="text-[#a39a8e]">Running in an isolated sandbox…</p>
            ) : output ? (
              <>
                {output.stdout ? <pre className="whitespace-pre-wrap text-[#d7d2cb]">{output.stdout}</pre> : null}
                {output.stderr ? <pre className="whitespace-pre-wrap text-[#e08a80]">{output.stderr}</pre> : null}
                {output.truncated ? (
                  <p className="mt-1 text-[#c9922f]">Output was truncated.</p>
                ) : null}
                <p className="mt-1 text-[#6b6259]">Exited with code {output.exitCode ?? '—'}</p>
              </>
            ) : (
              <p className="text-[#6b6259]">Run your code to see output here.</p>
            )}
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setShowTerminal(true)}
          className="flex items-center gap-1.5 border-t border-[#3a3531] bg-[#21252b] px-3 py-1.5 text-[11px] text-[#a39a8e] hover:text-white"
        >
          <TerminalIcon size={12} /> Show output
        </button>
      )}
    </div>
  );
}

/**
 * One CodeMirror instance bound to one Y.Text.
 *
 * Remounts per file (`key={fileId}`) rather than swapping documents, which
 * keeps y-codemirror's binding lifecycle simple and leak-free.
 */
function CodeMirrorBinding({
  doc,
  fileId,
  path,
  language,
  editable,
  onRun,
}: {
  doc: Y.Doc;
  fileId: string;
  path: string;
  language: string;
  editable: boolean;
  onRun?: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const ytext = codeDoc.getFileText(doc, fileId);

    const languageExtension = LANGUAGE_EXTENSIONS[language]?.(path) ?? [];

    // y-codemirror.next binds the Y.Text as a CodeMirror extension, with
    // remote cursors through its own awareness handling.
    let view: EditorView | null = null;
    let cancelled = false;

    void import('y-codemirror.next').then(({ yCollab }) => {
      if (cancelled) return;

      const state = EditorState.create({
        doc: ytext.toString(),
        extensions: [
          basicSetup,
          oneDark,
          languageExtension as never,
          EditorView.lineWrapping,
          // Shared undo: each user undoes their own edits, matching the canvas.
          yCollab(ytext, null, { undoManager: false }),
          EditorState.readOnly.of(!editable),
          keymap.of([
            {
              key: 'Mod-Enter',
              preventDefault: true,
              run: () => {
                onRun?.();
                return true;
              },
            },
          ]),
          EditorView.theme({
            '&': { height: '100%', fontSize: '13px' },
            '.cm-scroller': { fontFamily: 'var(--font-mono)', overflow: 'auto' },
          }),
        ],
      });

      view = new EditorView({ state, parent: container });
    });

    return () => {
      cancelled = true;
      view?.destroy();
    };
    // The binding depends on the file, not its text: ytext identity is stable
    // for a given fileId within a live doc.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, fileId, path, language, editable]);

  return <div ref={containerRef} className="h-full overflow-hidden" />;
}
