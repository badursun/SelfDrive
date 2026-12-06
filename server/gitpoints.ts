import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { bus } from './bus.ts';
import * as db from './db.ts';
import type { Task } from './types.ts';
import { t } from './i18n.ts';

const run = promisify(execFile);
const git = async (cwd: string, args: string[], maxBuffer = 8 * 1024 * 1024) => (await run('git', ['-C', cwd, ...args], { maxBuffer, timeout: 30_000 })).stdout;

/**
 * A git checkpoint per closed task: where HEAD was when the task was first handed to the developer, where it is when
 * the task closes, the commits in between, and whether uncommitted changes were left. A ref
 * refs/selfdrive/task-<id> marks the end point (not a branch: it does not show up in branch lists or get pushed).
 * The task's commits can be reverted in one go.
 */
export interface TaskPoint {
  taskId: number;
  title: string;
  closedAt: number;
  by: string;
  verdict: string | null;
  headBefore: string | null;
  headAfter: string | null;
  commits: { hash: string; subject: string }[];
  files: number;
  insertions: number;
  deletions: number;
  /** Uncommitted paths at close time (they are not part of the task's commits). */
  dirty: string[];
  ref: string | null;
  reverted?: { at: number; commits: number } | null;
}

const key = (projectId: string) => `points:${projectId}`;
export const taskPoints = (projectId: string) => db.kv.get<TaskPoint[]>(key(projectId)) ?? [];
function savePoint(projectId: string, p: TaskPoint) {
  const list = taskPoints(projectId).filter((x) => x.taskId !== p.taskId);
  db.kv.set(key(projectId), [p, ...list].slice(0, 400));
  bus.send({ type: 'points', projectId });
}

export async function recordClosure(projectId: string, path: string, task: Task, by: string) {
  try {
    const head = (await git(path, ['rev-parse', 'HEAD'])).trim();
    // The task's own start: its first checkpoint (later ones are re-dispatches after a rejection).
    const cp = db.evidence.forTask(projectId, task.id).find((e) => e.kind === 'checkpoint');
    const before: string | null = (cp?.data as any)?.head ?? null;
    let commits: TaskPoint['commits'] = [];
    let files = 0,
      insertions = 0,
      deletions = 0;
    if (before && before !== head) {
      commits = (await git(path, ['log', '--pretty=format:%h\t%s', `${before}..${head}`]))
        .split('\n')
        .filter(Boolean)
        .map((l) => ({ hash: l.split('\t')[0], subject: l.split('\t').slice(1).join('\t') }));
      const stat = await git(path, ['diff', '--shortstat', `${before}..${head}`]);
      files = Number(stat.match(/(\d+) files? changed/)?.[1] ?? 0);
      insertions = Number(stat.match(/(\d+) insertions?/)?.[1] ?? 0);
      deletions = Number(stat.match(/(\d+) deletions?/)?.[1] ?? 0);
    }
    // -z keeps raw paths (spaces, quotes, non-ASCII) out of Git's C-style quoting. Renames carry two records:
    // the destination first, then the source; the path that exists now is the one to keep.
    const entries = (await git(path, ['status', '--porcelain', '-z'])).split('\0').filter(Boolean);
    const dirty: string[] = [];
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      dirty.push(e.slice(3));
      // R/C can be in either status column; -z emits the source as a separate record.
      if (e[0] === 'R' || e[0] === 'C' || e[1] === 'R' || e[1] === 'C') i++;
    }
    const ref = `refs/selfdrive/task-${task.id}`;
    await git(path, ['update-ref', ref, head]).catch(() => {});
    const verdict = db.evidence.latest(projectId, task.id, 'verdict');
    savePoint(projectId, {
      taskId: task.id,
      title: task.title,
      closedAt: Date.now(),
      by,
      verdict: (verdict?.data as any)?.verdict ?? (db.evidence.latest(projectId, task.id, 'override') ? 'override' : null),
      headBefore: before,
      headAfter: head,
      commits,
      files,
      insertions,
      deletions,
      dirty: dirty.slice(0, 50),
      ref,
    });
  } catch {
    /* not a git repo, or git missing: nothing to record */
  }
}

export async function pointDiff(projectId: string, path: string, taskId: number) {
  const p = taskPoints(projectId).find((x) => x.taskId === taskId);
  if (!p?.headBefore || !p.headAfter || p.headBefore === p.headAfter) return { stat: '', diff: '', truncated: false };
  const range = `${p.headBefore}..${p.headAfter}`;
  const stat = await git(path, ['diff', '--stat=120', range]);
  const diff = await git(path, ['diff', '--no-color', range], 32 * 1024 * 1024);
  const max = 400_000;
  return { stat, diff: diff.slice(0, max), truncated: diff.length > max };
}

/** Undo the task's commits with revert commits (history is kept). Needs a clean working tree. */
export async function revertPoint(projectId: string, path: string, taskId: number) {
  const p = taskPoints(projectId).find((x) => x.taskId === taskId);
  if (!p) throw new Error(t('kontrol noktası yok'));
  if (p.reverted) throw new Error(t('zaten geri alındı'));
  if (!p.headBefore || !p.commits.length) throw new Error(t('bu görevin commit’i yok; geri alınacak bir şey yok'));
  const dirty = (await git(path, ['status', '--porcelain'])).trim();
  if (dirty) throw new Error(t('çalışma alanında commit edilmemiş değişiklik var; önce onları commit et ya da kaldır'));
  try {
    await git(path, ['revert', '--no-edit', `${p.headBefore}..${p.headAfter}`]);
  } catch (e: any) {
    await git(path, ['revert', '--abort']).catch(() => {});
    throw new Error(t('geri alma çakıştı ve iptal edildi (sonraki işler aynı yerleri değiştirmiş olabilir): {error}', { error: String(e.stderr ?? e.message).slice(0, 300) }));
  }
  savePoint(projectId, { ...p, reverted: { at: Date.now(), commits: p.commits.length } });
  return { reverted: p.commits.length };
}
