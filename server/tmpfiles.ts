import { execFile } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { DATA_DIR } from './config.ts';
import type { ProjectTmp } from './types.ts';

const run = promisify(execFile);

/**
 * Each project's agents get their own temporary folder (TMPDIR/TMP/TEMP point here), so what they leave behind
 * — throw-away browser profiles above all, hundreds of MB each — lands in one place SelfDrive can measure and
 * clear, instead of piling up unseen in the system temp folder.
 */
export const TMP_ROOT = join(DATA_DIR, 'tmp');
/** An entry nothing has written to for this long, and no running process names, is removed. */
export const TMP_IDLE_MS = 24 * 3600_000;

export function projectTmpDir(projectId: string) {
  return join(TMP_ROOT, projectId.replace(/[^\w-]/g, '_'));
}

export function projectTmpEnv(projectId: string): Record<string, string> {
  const dir = projectTmpDir(projectId);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch {
    return {};
  }
  return { TMPDIR: `${dir}/`, TMP: dir, TEMP: dir };
}

export interface TmpEntry {
  name: string;
  /** Newest modification time anywhere inside (bounded walk), ms. */
  touchedAt: number;
}

/** Newest mtime under a path; stops after `budget` entries so a huge tree cannot stall the daemon. */
function newestMtime(path: string, budget = { n: 20_000 }): number {
  let st;
  try {
    st = lstatSync(path);
  } catch {
    return 0;
  }
  let newest = st.mtimeMs;
  // Every entry must consume the budget, files included: `a && --n` skipped files and let one folder with
  // tens of thousands of cache files stall the daemon, contrary to this walk's bounded contract.
  if (--budget.n <= 0 || !st.isDirectory()) return newest;
  let names: string[] = [];
  try {
    names = readdirSync(path);
  } catch {
    return newest;
  }
  for (const n of names) {
    if (budget.n <= 0) break;
    newest = Math.max(newest, newestMtime(join(path, n), budget));
  }
  return newest;
}

async function sizeMb(path: string): Promise<number> {
  try {
    const { stdout } = await run('du', ['-sk', path], { timeout: 60_000, env: { ...process.env, LC_ALL: 'C' } });
    return Math.round(Number(stdout.trim().split(/\s/)[0] || 0) / 1024);
  } catch {
    return 0;
  }
}

export function listTmp(projectId: string): TmpEntry[] {
  const dir = projectTmpDir(projectId);
  if (!existsSync(dir)) return [];
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.map((name) => ({ name, touchedAt: newestMtime(join(dir, name)) }));
}

/** A command names an entry only when the path ends at a boundary; `dir/pro` is not `dir/profile`. */
function mentions(command: string, path: string): boolean {
  for (let at = command.indexOf(path); at >= 0; at = command.indexOf(path, at + 1)) {
    const next = command[at + path.length];
    if (next === undefined || !/[\w.-]/.test(next)) return true;
  }
  return false;
}

/**
 * Entries that can go: untouched for `idleMs` and not mentioned in any running command line (a browser started
 * with --user-data-dir=<entry> keeps its profile even when it has been idle for a day).
 */
export function staleTmp(projectId: string, commands: string[], idleMs = TMP_IDLE_MS, now = Date.now(), entries = listTmp(projectId)): string[] {
  const dir = projectTmpDir(projectId);
  // projectTmpEnv publishes TMPDIR with a trailing slash, so a process using $TMPDIR/<entry> names it with two
  // slashes. Normalise that spelling before matching, or a live profile looks idle and gets removed.
  const named = commands.map((c) => c.replace(/\/{2,}/g, '/'));
  return entries
    .filter((e) => now - e.touchedAt > idleMs)
    .filter((e) => !named.some((c) => mentions(c, join(dir, e.name))))
    .map((e) => e.name);
}

export function removeTmp(projectId: string, names: string[]): number {
  const dir = projectTmpDir(projectId);
  let removed = 0;
  for (const n of names) {
    if (!n || n.includes('/') || n === '.' || n === '..') continue;
    try {
      rmSync(join(dir, n), { recursive: true, force: true });
      removed++;
    } catch {}
  }
  return removed;
}

/** Size and stale count; `stale` = removable now (idle past TMP_IDLE_MS and not named by a running process). */
export async function tmpInfo(projectId: string, commands: string[]): Promise<ProjectTmp> {
  const path = projectTmpDir(projectId);
  const entries = listTmp(projectId);
  return {
    path,
    sizeMb: entries.length ? await sizeMb(path) : 0,
    entries: entries.length,
    stale: staleTmp(projectId, commands, TMP_IDLE_MS, Date.now(), entries).length,
    checkedAt: Date.now(),
  };
}
