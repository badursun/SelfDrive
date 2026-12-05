import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import * as db from './db.ts';
import * as mesh from './mesh.ts';
import type { Project, Role } from './types.ts';

/**
 * One project on two machines ("ortak proje"): the same git repository, linked by the user, with one main machine.
 *  - Identity: the normalised origin URL and the root commit; a match on another machine is offered for linking.
 *  - Code moves through the shared remote. Other machines work on sd/<machine>/<topic> branches and never push main
 *    (a pre-push hook enforces it); the main machine's manager merges a branch after the auditor passed it.
 *  - Each side keeps its own copy of the link (kv `links:<projectId>`); changes go to the other side over the mesh.
 *  - A watcher fetches the remote and turns branch changes into events (new branch, new commits, merged).
 */

const run = promisify(execFile);
const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes -o ConnectTimeout=10 -o StrictHostKeyChecking=accept-new' };

export interface GitIdentity {
  remote: string | null;
  root: string | null;
  branch: string | null;
}

/** github.com/user/repo for git@github.com:user/repo.git, https://github.com/user/repo(.git), ssh://git@host/user/repo */
export function normalizeRemote(url: string | null): string | null {
  if (!url) return null;
  let u = url.trim().replace(/\/+$/, '').replace(/\.git$/, '');
  const scp = u.match(/^[^@/]+@([^:/]+):(.+)$/); // git@host:path
  if (scp) u = `${scp[1]}/${scp[2]}`;
  else u = u.replace(/^[a-z+]+:\/\//i, '').replace(/^[^@/]+@/, '');
  // SelfDrive's per-repository ssh alias (gitClone.ts) is github.com
  return u.toLowerCase().replace(/^sd-github-[^/]+\//, 'github.com/');
}

export async function gitIdentity(path: string): Promise<GitIdentity> {
  const g = async (args: string[]) => {
    try {
      return (await run('git', ['-C', path, ...args], { timeout: 8000, env: GIT_ENV })).stdout.trim() || null;
    } catch {
      return null;
    }
  };
  const [remote, roots, branch] = await Promise.all([g(['remote', 'get-url', 'origin']), g(['rev-list', '--max-parents=0', 'HEAD']), g(['rev-parse', '--abbrev-ref', 'HEAD'])]);
  return { remote: normalizeRemote(remote), root: roots?.split('\n').sort()[0] ?? null, branch };
}

export const sameRepo = (a: GitIdentity, b: GitIdentity) => !!((a.root && a.root === b.root) || (a.remote && a.remote === b.remote));

// ---------------- links ----------------

export interface Link {
  id: string;
  peerId: string;
  peerName: string;
  peerProjectId: string;
  peerProjectName: string;
  /** which side merges into main */
  main: 'here' | 'peer';
  remote: string | null;
  createdAt: number;
}

const key = (projectId: string) => `links:${projectId}`;
export const links = (projectId: string) => db.kv.get<Link[]>(key(projectId)) ?? [];
export const saveLinks = (projectId: string, list: Link[]) => db.kv.set(key(projectId), list);
export const isMain = (projectId: string) => links(projectId).every((l) => l.main === 'here');

const slug = (s: string) =>
  s
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'I')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // ü→u, ş→s, ç→c, ğ→g, ö→o
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24) || 'makine';
/** This machine's branch prefix in shared projects. */
export const branchPrefix = () => `sd/${slug(mesh.node().name)}/`;

// ---------------- pre-push guard (machines that are not the main one) ----------------

const HOOK_MARK = '# selfdrive:pre-push';
/** What an unlinked project's hook becomes. It carries no marker, so syncHook must still recognise it as ours. */
const INACTIVE_HOOK = '#!/bin/sh\nexit 0\n';
const HOOK = `#!/bin/sh
${HOOK_MARK} — this machine is not the main machine of a shared SelfDrive project: main is merged only there.
while read local_ref local_sha remote_ref remote_sha; do
  case "$remote_ref" in
    refs/heads/main|refs/heads/master)
      echo "SelfDrive: bu makine ortak projenin ana makinesi değil; main'e yalnızca ana makine birleştirir. Kendi dalına (sd/...) push et." >&2
      exit 1 ;;
  esac
done
exit 0
`;

/** Install or remove the guard; never touches a hook that is not ours. */
export function syncHook(project: Project): 'installed' | 'removed' | 'foreign' | 'none' {
  // A linked worktree has `.git` as a file; its hooks live in the repository's common git dir. Ask Git for the
  // path so worktrees share the guard instead of silently returning 'none'.
  let dir: string;
  try {
    const out = execFileSync('git', ['-C', project.path, 'rev-parse', '--git-path', 'hooks'], { encoding: 'utf8', timeout: 5000 }).trim();
    dir = isAbsolute(out) ? out : resolve(project.path, out);
  } catch {
    // Not a repository Git can resolve (a bare folder, or a fixture with a hand-made .git/hooks): keep the old
    // layout rather than dropping the guard.
    dir = join(project.path, '.git', 'hooks');
  }
  if (!existsSync(dir)) return 'none';
  const f = join(dir, 'pre-push');
  const content = existsSync(f) ? readFileSync(f, 'utf8') : null;
  // The inactive stub written on unlink carries no marker; recognising it keeps our own hook ours, so a
  // relink re-arms the guard instead of classifying the stub as someone else's hook and leaving main open.
  const ours = content !== null && (content.includes(HOOK_MARK) || content === INACTIVE_HOOK);
  const want = links(project.id).length > 0 && !isMain(project.id);
  if (want) {
    if (content !== null && !ours) return 'foreign';
    writeFileSync(f, HOOK);
    chmodSync(f, 0o755);
    return 'installed';
  }
  if (ours) {
    writeFileSync(f, INACTIVE_HOOK);
    return 'removed';
  }
  return 'none';
}

// ---------------- what the agents are told ----------------

export function promptSection(project: Project, role: Role): string {
  const ls = links(project.id);
  if (!ls.length) return '';
  const peers = ls.map((l) => `"${l.peerName}"`).join(', ');
  const mine = branchPrefix();
  if (!isMain(project.id)) {
    const main = ls.find((l) => l.main === 'peer');
    return `

## Shared project (several machines)
This project is shared with ${peers}; the main machine is "${main?.peerName ?? 'the other machine'}". Code moves through the git remote (origin).
- Work only on branches named \`${mine}<short-topic>\` (e.g. \`${mine}p03-t12-login\`); create one per task from the latest origin/main.
- Commit there and push the branch to origin. Never commit on, push to or merge into main/master (a git hook refuses it here).
- When a branch is ready, say so in your report with the branch name and the last commit; the main machine merges it after its auditor checks it.
${role === 'manager' ? '- Before dispatching, make sure the developer knows the branch to use; keep one branch per task.\n' : ''}`;
  }
  return `

## Shared project (several machines)
This project is shared with ${peers}. This machine is the main one: only here is anything merged into main.
- The other machines push branches named \`sd/<machine>/<topic>\` to origin; SelfDrive tells you when one appears or changes.
${
  role === 'manager'
    ? '- Merge such a branch into main only after the auditor has verified it (ask for an audit of the branch) and the project checks pass. Prefer `git merge --no-ff`; on a conflict stop and ask the user.\n- After merging, push main and tell the other machine (the branch is reported as merged automatically).\n'
    : '- Do not merge other machines\' branches yourself; the manager decides.\n'
}`;
}

// ---------------- watching the shared branches ----------------

export interface BranchState {
  sha: string;
  at: number;
  subject: string;
  merged: boolean;
}
export type BranchEvent =
  | { type: 'new'; branch: string; s: BranchState }
  | { type: 'commits'; branch: string; s: BranchState; count: number }
  | { type: 'merged'; branch: string; s: BranchState }
  | { type: 'gone'; branch: string };

const snapKey = (projectId: string) => `branches:${projectId}`;

/** Fetch origin and compare sd/* branches with the last look. */
export async function scanBranches(project: Project): Promise<BranchEvent[]> {
  const p = project.path;
  try {
    await run('git', ['-C', p, 'fetch', '--prune', '--quiet', 'origin'], { timeout: 60_000, env: GIT_ENV });
  } catch {
    return []; // offline / no credentials: try next time
  }
  let out = '';
  try {
    out = (await run('git', ['-C', p, 'for-each-ref', 'refs/remotes/origin/sd/', '--format=%(refname:strip=3)\t%(objectname)\t%(committerdate:unix)\t%(subject)'], { env: GIT_ENV })).stdout;
  } catch {
    return [];
  }
  const mainRef = ['origin/main', 'origin/master'].find((r) => {
    try {
      execFileSync('git', ['-C', p, 'rev-parse', '--verify', '--quiet', r], { env: GIT_ENV });
      return true;
    } catch {
      return false;
    }
  });
  const now: Record<string, BranchState> = {};
  for (const line of out.split('\n').filter(Boolean)) {
    const [branch, sha, at, ...subj] = line.split('\t');
    let merged = false;
    if (mainRef)
      try {
        execFileSync('git', ['-C', p, 'merge-base', '--is-ancestor', sha, mainRef], { env: GIT_ENV });
        merged = true;
      } catch {}
    now[branch] = { sha, at: Number(at) * 1000, subject: subj.join('\t'), merged };
  }
  const prev = db.kv.get<Record<string, BranchState>>(snapKey(project.id));
  db.kv.set(snapKey(project.id), now);
  if (!prev) return []; // first look: remember, do not announce history
  const ev: BranchEvent[] = [];
  for (const [b, s] of Object.entries(now)) {
    const o = prev[b];
    if (!o) ev.push(s.merged ? { type: 'merged', branch: b, s } : { type: 'new', branch: b, s });
    else if (o.sha !== s.sha && !s.merged) {
      let count = 1;
      try {
        count = Number(execFileSync('git', ['-C', p, 'rev-list', '--count', `${o.sha}..${s.sha}`], { encoding: 'utf8', env: GIT_ENV }).trim()) || 1;
      } catch {}
      ev.push({ type: 'commits', branch: b, s, count });
    } else if (!o.merged && s.merged) ev.push({ type: 'merged', branch: b, s });
  }
  for (const b of Object.keys(prev)) if (!now[b] && !prev[b].merged) ev.push({ type: 'gone', branch: b });
  return ev;
}
