'use server';

import {
  AppError,
  createId,
  executeCodeSchema,
} from '@playground/shared';
import { codeDoc } from '@playground/collab';
import { requireAppAccess, supabase } from '@playground/db';
import { requireUserId } from '@/lib/auth';
import { emitActivity } from '@/lib/activity';
import { enforceRateLimit } from '@/lib/rate-limit';
import { runAction, type ActionResult } from '@/lib/api';

/**
 * Code execution actions.
 *
 * The sandbox contract (§25): the app server never runs user code. It resolves
 * permissions, materialises the project from the CRDT, and forwards it to the
 * isolated code-runner service over an authenticated HTTP call. Every step is
 * capped — output size, runtime, and how often a user may run anything.
 */

const CODE_RUNNER_URL = () => process.env.CODE_RUNNER_URL ?? '';
const CODE_RUNNER_SECRET = () => process.env.CODE_RUNNER_SECRET ?? '';

export interface ExecuteResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  truncated: boolean;
  runId: string;
}

export async function executeCodeAction(
  projectId: string,
  entryPath: string,
  language: string,
  liveFiles?: { path: string; content: string }[],
): Promise<ActionResult<ExecuteResult>> {
  return runAction(async () => {
    const userId = await requireUserId();
    await enforceRateLimit('execute', userId);

    const parsed = executeCodeSchema.parse({ projectId, entry: entryPath, language });

    /**
     * The files to run.
     *
     * The live CRDT copy comes from the client when an editor is open — the
     * database copy lags the realtime server's debounced snapshot, and a
     * freshly-created file would otherwise be "missing". This is not a trust
     * boundary: the sandbox exists precisely to run the caller's own code, and
     * a participant with `code:execute` could paste the same content into the
     * editor regardless. Without client files (e.g. an API caller), the
     * persisted project is used.
     */
    let runFiles = liveFiles;
    if (runFiles) {
      if (runFiles.length === 0 || runFiles.length > 200) {
        throw AppError.badRequest('A run needs between 1 and 200 files.');
      }
      if (runFiles.some((file) => typeof file.path !== 'string' || typeof file.content !== 'string')) {
        throw AppError.badRequest('Malformed file payload.');
      }
      if (runFiles.some((file) => file.path.includes('..') || file.path.startsWith('/'))) {
        throw AppError.badRequest('Unsafe file path in the payload.');
      }
      const totalBytes = runFiles.reduce((total, file) => total + Buffer.byteLength(file.content, 'utf8'), 0);
      if (totalBytes > 2 * 1024 * 1024) {
        throw AppError.tooLarge('The project is too large to run (2 MB limit).');
      }
    }

    const { access, playground } = await requireAppAccess(userId, 'code', parsed.projectId);
    if (!access.capabilities.has('code:execute')) {
      throw AppError.forbidden('You cannot run code in this playground.');
    }

    const settings = (playground.settings ?? {}) as { allowCodeExecution?: boolean };
    if (settings.allowCodeExecution === false) {
      throw AppError.forbidden('The host has turned off code execution here.');
    }

    const { data: project } = await supabase
      .from('code_projects')
      .select('id, language, entryPath')
      .eq('id', parsed.projectId)
      .is('deletedAt', null)
      .maybeSingle();
    if (!project) throw AppError.notFound('That code workspace could not be found.');

    const files = runFiles ?? codeDoc.exportProject(await loadProjectDocument(parsed.projectId));

    const entry = files.find((file) => file.path === parsed.entry);
    if (!entry) throw AppError.badRequest(`There is no file at ${parsed.entry}.`);

    const runId = createId('run');
    const runnerUrl = CODE_RUNNER_URL();
    const runnerSecret = CODE_RUNNER_SECRET();

    if (!runnerUrl || !runnerSecret) {
      throw AppError.dependencyUnavailable(
        'Code execution is not configured on this deployment (CODE_RUNNER_URL).',
      );
    }

    await supabase.from('code_runs').insert({
      id: runId,
      projectId: parsed.projectId,
      userId,
      status: 'RUNNING',
      language: parsed.language,
      entry: parsed.entry,
      startedAt: new Date().toISOString(),
    });

    let result: ExecuteResult;

    try {
      const response = await fetch(`${runnerUrl.replace(/\/$/, '')}/run`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${runnerSecret}`,
        },
        body: JSON.stringify({
          runId,
          language: parsed.language,
          entry: parsed.entry,
          files,
        }),
        signal: AbortSignal.timeout(30_000),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw AppError.dependencyUnavailable(
          body?.error?.message ?? 'The code runner rejected this request.',
        );
      }

      const data = (await response.json()) as {
        stdout: string;
        stderr: string;
        exitCode: number | null;
        durationMs: number;
        truncated: boolean;
      };

      result = {
        stdout: data.stdout ?? '',
        stderr: data.stderr ?? '',
        exitCode: data.exitCode,
        durationMs: data.durationMs ?? 0,
        truncated: Boolean(data.truncated),
        runId,
      };

      await supabase
        .from('code_runs')
        .update({
          status: data.exitCode === 0 ? 'SUCCEEDED' : 'FAILED',
          stdout: result.stdout.slice(0, 60_000),
          stderr: result.stderr.slice(0, 60_000),
          exitCode: data.exitCode,
          durationMs: data.durationMs,
          truncated: result.truncated,
          finishedAt: new Date().toISOString(),
        })
        .eq('id', runId);
    } catch (error) {
      const failed = error instanceof AppError ? error.message : 'The code runner could not be reached.';

      await supabase
        .from('code_runs')
        .update({
          status: 'REJECTED',
          stderr: failed.slice(0, 60_000),
          finishedAt: new Date().toISOString(),
        })
        .eq('id', runId)
        .then(undefined, () => undefined);

      if (error instanceof AppError) throw error;
      throw AppError.dependencyUnavailable('The code runner could not be reached. Is it running?');
    }

    await emitActivity({
      type: 'CODE_EXECUTED',
      organizationId: access.organizationId,
      workspaceId: access.workspaceId,
      playgroundId: access.playgroundId,
      actor: await actorOf(userId),
      target: { type: 'code_file', id: parsed.projectId, label: parsed.entry },
      metadata: { runId, exitCode: result.exitCode, durationMs: result.durationMs, language: parsed.language },
    }).catch(() => undefined);

    return result;
  });
}

/**
 * Loads the live project document.
 *
 * Prefers the stored snapshot (correct for cold projects); a live room's state
 * is the realtime server's job to persist, and the snapshot lag is bounded by
 * its debounce. For execution, "a second behind" is acceptable; "stale by a
 * minute" would not be — hence the snapshot is written on room close too.
 */
async function loadProjectDocument(projectId: string): Promise<import('yjs').Doc> {
  const Y = await import('yjs');

  const { data: row } = await supabase
    .from('code_projects')
    .select('id')
    .eq('id', projectId)
    .maybeSingle();

  const doc = new Y.Doc();
  if (!row) return doc;

  const { data: files } = await supabase
    .from('code_files')
    .select('id, snapshot, content, path, language, createdById')
    .eq('projectId', projectId)
    .is('deletedAt', null);

  let restored = false;
  for (const file of files ?? []) {
    if (file.snapshot) {
      Y.applyUpdate(doc, new Uint8Array(file.snapshot as Uint8Array), 'storage');
      restored = true;
    }
  }

  if (!restored) {
    for (const file of files ?? []) {
      try {
        codeDoc.createFile(
          doc,
          {
            id: file.id as string,
            path: file.path as string,
            content: (file.content as string | null) ?? '',
            language: file.language as string,
            userId: file.createdById as string,
          },
          'storage',
        );
      } catch {
        // Skip a duplicate or invalid path rather than failing execution.
      }
    }
  }

  return doc;
}

async function actorOf(userId: string) {
  const { data: user } = await supabase
    .from('users')
    .select('id, name, avatar_url, color')
    .eq('id', userId)
    .maybeSingle();
  return user
    ? {
        id: user.id as string,
        name: user.name as string,
        avatarUrl: (user.avatar_url as string | null) ?? null,
        color: user.color as string,
      }
    : { id: userId, name: 'Someone', avatarUrl: null, color: null };
}
