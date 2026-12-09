import { execFile, spawn } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { CheckResult, Observation } from './types.ts';
import { agentEnv } from './env.ts';
import { t } from './i18n.ts';
import { signalChild } from './childSignal.ts';

const run = promisify(execFile);
// macOS ships zsh at this path; Linux systems do not, but every supported platform has a POSIX shell.
const CHECK_SHELL = process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh';

/** One tool call the developer made, as SelfDrive saw it (hooks, Codex items, rollout). */
export interface ToolEntry {
  name: string;
  detail: string;
  output: string;
  ok: boolean | null;
  files: string[];
  ts: number;
}

async function git(cwd: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await run('git', args, { cwd, timeout: 15000, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C' } });
    return stdout;
  } catch {
    return null;
  }
}

/** Content+mode signature of a working-tree path; a deleted path gets a stable marker. */
async function pathState(cwd: string, p: string): Promise<string> {
  const hash = await git(cwd, ['hash-object', '--no-filters', '--', p]);
  let mode = '';
  try {
    mode = lstatSync(join(cwd, p)).mode.toString(8);
  } catch {}
  return `${mode}:${hash?.trim() ?? 'missing'}`;
}

/** Everything dirty relative to HEAD at one point in time, so later comparisons can tell old work from new. */
async function uncommittedState(cwd: string): Promise<Record<string, string>> {
  const state: Record<string, string> = {};
  const tracked = (await git(cwd, ['diff', '--name-only', '--no-renames', '-z', 'HEAD'])) ?? '';
  const untracked = (await git(cwd, ['ls-files', '--others', '--exclude-standard', '-z'])) ?? '';
  for (const p of new Set([...tracked.split('\0'), ...untracked.split('\0')].filter(Boolean))) state[p] = await pathState(cwd, p);
  return state;
}

/** `git diff --name-status -z` records as [path, status]; a rename/copy carries old and new path, the new one is kept. */
function nameStatusZ(out: string): [string, string][] {
  const f = out.split('\0');
  const entries: [string, string][] = [];
  for (let i = 0; i < f.length && f[i]; ) {
    const status = f[i];
    const twoPaths = status[0] === 'R' || status[0] === 'C';
    entries.push([f[i + (twoPaths ? 2 : 1)], status]);
    i += twoPaths ? 3 : 2;
  }
  return entries;
}

/** Undo Git's C-style path quoting (core.quotePath), as stored in `dirty` by `git status --porcelain`. */
function unquoteGitPath(p: string): string {
  if (p.length < 2 || !p.startsWith('"') || !p.endsWith('"')) return p;
  // Code points, not UTF-16 units: with core.quotePath=false an astral character stays literal inside the quotes.
  const s = Array.from(p.slice(1, -1));
  const esc: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };
  const bytes: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const octal = s.slice(i + 1, i + 4).join('');
    if (s[i] !== '\\' || i + 1 >= s.length) {
      bytes.push(...Buffer.from(s[i], 'utf8'));
    } else if (/^[0-7]{3}$/.test(octal)) {
      bytes.push(parseInt(octal, 8));
      i += 3;
    } else {
      const e = esc[s[i + 1]];
      bytes.push(...(e === undefined ? Buffer.from(s[i + 1], 'utf8') : [e]));
      i++;
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

export interface Checkpoint {
  head: string | null;
  dirty: string[];
  /** Signatures of pre-existing uncommitted work; absent in checkpoints saved by older versions. */
  state?: Record<string, string>;
  ts: number;
}

/** Where the repo stood when a task was handed over, to compare against at report time. */
export async function checkpoint(cwd: string): Promise<Checkpoint> {
  const head = (await git(cwd, ['rev-parse', 'HEAD']))?.trim() ?? null;
  const status = (await git(cwd, ['status', '--porcelain'])) ?? '';
  return { head, dirty: status.split('\n').filter(Boolean).map((l) => l.slice(3)), state: await uncommittedState(cwd), ts: Date.now() };
}

const TEST_CMD = /\b(test|tests|jest|vitest|pytest|go test|cargo test|rspec|phpunit|mocha|playwright|cypress|make (ci|test|check)|npm (run )?test|pnpm (run )?test|yarn test|bun test|ctest|tox|unittest)\b/i;
const CLAIMS_TESTS = /\b(tests? (pass|passed|geçti|green|ok)|all tests|tüm testler|testler geçti|PASS\b|ci (geçti|passed|green))/i;
const CLAIMS_COMMIT = /\b(commit(ted|ledim|ledi|lendi)?|committed|push(ed)?)\b/i;
const CLAIMS_NO_CHANGE = /(değişiklik yok|kod değişikliği yok|no (code )?changes?|nothing changed|hiçbir dosya)/i;
const PATH_TOKEN = /(?:^|[\s`'"(])((?:[\w.-]+\/)+[\w.-]+\.[a-z0-9]{1,6})(?=[\s`'"):,]|$)/gi;

/** Compare the report with what actually happened between the checkpoint and now. */
export async function observe(cwd: string, cp: Checkpoint | null, tools: ToolEntry[], claim: string): Promise<Observation> {
  const headAfter = (await git(cwd, ['rev-parse', 'HEAD']))?.trim() ?? null;
  const isGit = headAfter !== null;
  const flags: Observation['flags'] = [];
  let commits: string[] = [];
  let files: { path: string; status: string }[] = [];

  if (isGit && cp?.head) {
    const baseline = cp.state;
    const current = baseline ? await uncommittedState(cwd) : null;
    const committed = new Map<string, string>();
    if (cp.head !== headAfter) {
      commits = ((await git(cwd, ['log', '--oneline', `${cp.head}..HEAD`])) ?? '').split('\n').filter(Boolean);
      // -z: paths verbatim, matching the -z keys of the checkpoint signatures (git-diff(1), core.quotePath).
      const committedDiff = (await git(cwd, ['diff', '--name-status', '-z', cp.head, headAfter])) ?? '';
      for (const [path, status] of nameStatusZ(committedDiff)) committed.set(path, status);
    }
    const diff = (await git(cwd, ['diff', '--name-status', '-z', cp.head])) ?? '';
    const seen = new Set<string>();
    const add = (path: string, status: string) => {
      if (!seen.has(path)) {
        seen.add(path);
        files.push({ path, status });
      }
    };
    for (const [path, status] of committed) add(path, status);
    for (const [path, status] of nameStatusZ(diff)) {
      if (committed.has(path)) continue;
      if (baseline && current && baseline[path] === current[path]) continue;
      add(path, status);
    }
    const untracked = ((await git(cwd, ['ls-files', '--others', '--exclude-standard', '-z'])) ?? '').split('\0').filter(Boolean);
    const legacyDirty = new Set(cp.dirty.map(unquoteGitPath));
    for (const u of untracked) {
      if (files.some((f) => f.path === u)) continue;
      if (baseline && current) {
        if (baseline[u] === current[u]) continue;
      } else if (legacyDirty.has(u)) continue;
      add(u, '?');
    }
    if (baseline && current) {
      for (const [path, sig] of Object.entries(baseline)) {
        if (current[path] === sig || committed.has(path)) continue;
        // No longer dirty is not the same as gone: an edit reverted to HEAD leaves the file in place.
        let exists = true;
        try {
          lstatSync(join(cwd, path));
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code;
          exists = code !== 'ENOENT' && code !== 'ENOTDIR';
        }
        add(path, exists ? 'M' : 'D');
      }
    }
  }

  const shell = tools.filter((t) => /^(bash|shell|exec_command|local_shell)$/i.test(t.name) || t.name === 'shell');
  const commands = shell.map((t) => ({ cmd: t.detail, ok: t.ok, output: t.output.slice(-1500) }));
  const edited = new Set(tools.flatMap((t) => t.files));

  // --- claim checks (plain heuristics; the verifier still has to look for itself) ---
  const ranTests = shell.some((t) => TEST_CMD.test(t.detail));
  if (CLAIMS_TESTS.test(claim) && !ranTests)
    flags.push({ level: 'warn', text: t('Rapor testlerin geçtiğini söylüyor, ama bu görev sırasında hiçbir test komutu çalıştırılmadı.') });
  const failedTests = shell.filter((t) => TEST_CMD.test(t.detail) && t.ok === false);
  if (failedTests.length && CLAIMS_TESTS.test(claim))
    flags.push({ level: 'warn', text: t('Rapor testlerin geçtiğini söylüyor, ama çalışan test komutlarından {n} tanesi hata verdi.', { n: failedTests.length }) });
  if (isGit && CLAIMS_COMMIT.test(claim) && !/commit (yok|atılmadı|yapılmadı)|no commit|commit YOK/i.test(claim) && cp?.head === headAfter)
    flags.push({ level: 'warn', text: t('Rapor commit atıldığını söylüyor, ama HEAD değişmemiş.') });
  if (isGit && CLAIMS_NO_CHANGE.test(claim) && files.length)
    flags.push({ level: 'warn', text: t('Rapor değişiklik olmadığını söylüyor, ama git\'te {n} değişen dosya var.', { n: files.length }) });
  if (isGit && !cp?.head)
    flags.push({ level: 'info', text: t('Bu görev için başlangıç kontrol noktası yok (SelfDrive gönderilmeden önce başlamış); değişiklikler karşılaştırılamadı.') });
  else if (isGit && !CLAIMS_NO_CHANGE.test(claim) && !files.length && !commits.length && edited.size === 0)
    flags.push({ level: 'info', text: t('Bu görev sırasında git\'te hiçbir değişiklik görülmedi.') });
  const mentioned = [...claim.matchAll(PATH_TOKEN)].map((m) => m[1]);
  const changedPaths = new Set([...files.map((f) => f.path), ...edited]);
  const ghost = [...new Set(mentioned)].filter((p) => ![...changedPaths].some((c) => c.endsWith(p) || p.endsWith(c)));
  if (isGit && ghost.length && files.length)
    flags.push({ level: 'info', text: t('Raporda geçen ama bu görevde değişmeyen dosyalar: {files}', { files: ghost.slice(0, 6).join(', ') }) });
  if (!isGit) flags.push({ level: 'info', text: t('Proje bir git deposu değil; değişiklikler dosya bazında izlenemedi.') });
  if (!shell.length) flags.push({ level: 'info', text: t('Bu görev sırasında hiç kabuk komutu çalıştırılmadı.') });

  return { headBefore: cp?.head ?? null, headAfter, commits, files, commands, flags, claim, git: isGit };
}

/** Run the project's "definition of done" commands ourselves: nobody's word needed. */
export async function runChecks(cwd: string, cmds: string[], onStep: (i: number) => void): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  for (let i = 0; i < cmds.length; i++) {
    onStep(i);
    const cmd = cmds[i];
    const started = Date.now();
    const result = await new Promise<CheckResult>((resolve) => {
      const child = spawn(CHECK_SHELL, ['-lc', cmd], { cwd, env: agentEnv(), stdio: ['ignore', 'pipe', 'pipe'], detached: true });
      // The shell can spawn a command that keeps the pipes open; the timeout must reach the whole group.
      const signalGroup = (signal: NodeJS.Signals) => {
        try {
          if (child.pid) process.kill(-child.pid, signal);
        } catch {}
        signalChild(child, signal);
      };
      let out = '';
      const keep = (d: Buffer) => {
        out += d.toString('utf8');
        if (out.length > 200_000) out = out.slice(-100_000);
      };
      child.stdout.on('data', keep);
      child.stderr.on('data', keep);
      let killTimer: NodeJS.Timeout | undefined;
      const timer = setTimeout(() => {
        signalGroup('SIGTERM');
        // A check that ignores SIGTERM must not pin a task in verification forever.
        killTimer = setTimeout(() => signalGroup('SIGKILL'), 5000);
      }, 20 * 60_000);
      child.on('close', (code) => {
        clearTimeout(timer);
        clearTimeout(killTimer);
        resolve({ cmd, code, ok: code === 0, output: out.slice(-6000), ms: Date.now() - started });
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        clearTimeout(killTimer);
        resolve({ cmd, code: null, ok: false, output: err.message, ms: Date.now() - started });
      });
    });
    results.push(result);
  }
  return results;
}

/** Acceptance criteria are simply the "- [ ] …" lines of a task's description. */
export function criteriaOf(description: string): string[] {
  return description
    .split('\n')
    .map((l) => l.match(/^\s*[-*]\s*\[[ xX]\]\s+(.+)$/)?.[1]?.trim())
    .filter((x): x is string => !!x);
}

const CHECK_LINE = /^(\s*[-*]\s*\[)([ xX])(\]\s+)(.+)$/;
const normCriterion = (s: string) =>
  s
    .toLowerCase()
    .replace(/[`*_]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[.;:,]+$/, '')
    .trim();

/**
 * Writes a verdict's per-criterion results back onto the "- [ ] …" lines of a description, so the board shows what
 * was checked. Lines are matched by text, else by position when the counts agree. On a pass, a line the verdict
 * did not mention is ticked (the task was accepted as a whole); a criterion the verdict marked not met stays open.
 */
export function tickCriteria(description: string, results: { item: string; ok: boolean }[], pass: boolean): string {
  const lines = description.split('\n');
  const checks = lines.flatMap((l, i) => {
    const m = l.match(CHECK_LINE);
    return m ? [{ i, m, key: normCriterion(m[4]) }] : [];
  });
  if (!checks.length) return description;
  const mark = new Map<number, boolean>();
  const left = results.filter((r) => {
    const c = checks.find((c) => !mark.has(c.i) && c.key === normCriterion(r.item));
    if (c) mark.set(c.i, r.ok);
    return !c;
  });
  if (left.length && results.length === checks.length) {
    const unmarked = checks.filter((c) => !mark.has(c.i));
    if (unmarked.length === left.length) unmarked.forEach((c, k) => mark.set(c.i, left[k].ok));
  }
  for (const c of checks) {
    const ok = mark.get(c.i) ?? (pass ? true : null);
    if (ok === null) continue;
    lines[c.i] = `${c.m[1]}${ok ? 'x' : ' '}${c.m[3]}${c.m[4]}`;
  }
  return lines.join('\n');
}

/** Exit status from a Codex command output ("Exit code: 1", "Process exited with code 0"). */
export function exitFromOutput(out: string): boolean | null {
  const m = out.match(/(?:exit(?:ed)?(?: with)? code[:\s]+|exit status[:\s]+)(-?\d+)/i);
  return m ? Number(m[1]) === 0 : null;
}
