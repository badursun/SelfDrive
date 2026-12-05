import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type { CheckResult, Observation } from './types.ts';
import { agentEnv } from './env.ts';
import { t } from './i18n.ts';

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

export interface Checkpoint {
  head: string | null;
  dirty: string[];
  ts: number;
}

/** Where the repo stood when a task was handed over, to compare against at report time. */
export async function checkpoint(cwd: string): Promise<Checkpoint> {
  const head = (await git(cwd, ['rev-parse', 'HEAD']))?.trim() ?? null;
  const status = (await git(cwd, ['status', '--porcelain'])) ?? '';
  return { head, dirty: status.split('\n').filter(Boolean).map((l) => l.slice(3)), ts: Date.now() };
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
    if (cp.head !== headAfter) commits = ((await git(cwd, ['log', '--oneline', `${cp.head}..HEAD`])) ?? '').split('\n').filter(Boolean);
    const diff = (await git(cwd, ['diff', '--name-status', cp.head])) ?? '';
    files = diff
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [status, ...rest] = l.split('\t');
        return { path: rest[rest.length - 1], status };
      });
    const untracked = ((await git(cwd, ['ls-files', '--others', '--exclude-standard'])) ?? '').split('\n').filter(Boolean);
    for (const u of untracked) if (!cp.dirty.includes(u) && !files.some((f) => f.path === u)) files.push({ path: u, status: '?' });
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
        child.kill(signal);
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

/** Exit status from a Codex command output ("Exit code: 1", "Process exited with code 0"). */
export function exitFromOutput(out: string): boolean | null {
  const m = out.match(/(?:exit(?:ed)?(?: with)? code[:\s]+|exit status[:\s]+)(-?\d+)/i);
  return m ? Number(m[1]) === 0 : null;
}
