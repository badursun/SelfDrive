import { execFile, spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import * as pty from 'node-pty';
import { bus } from './bus.ts';
import { agentEnv } from './env.ts';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DATA_DIR } from './config.ts';
import { t } from './i18n.ts';
import { signalChild } from './childSignal.ts';

/**
 * Agent CLIs SelfDrive can install on this machine (and so on any paired machine, through it).
 *
 * They go into SelfDrive's own folder (<data>/tools, `npm install -g --prefix`), never system-wide; the
 * binary lookup (adapters/registry.ts) also searches <data>/tools/bin. Only the packages listed here can be
 * installed: the API takes an agent id, never a package name or a command.
 */
export const TOOLS_DIR = join(DATA_DIR, 'tools');
export const TOOLS_BIN = join(TOOLS_DIR, 'bin');

export interface ToolSpec {
  id: string;
  /** npm package that provides the CLI */
  pkg: string;
  /** older package names for the same CLI; removed first (they would clash on the binary name) */
  legacy?: string[];
  /** sign-in, run in an in-app terminal on this machine (fixed arguments; nothing comes from the client) */
  login: string[];
  /** sign-in state: arguments, and how to read the output */
  status: { args: string[]; ok: (out: string) => boolean | null };
  home: string;
}

export const TOOL_SPECS: ToolSpec[] = [
  {
    id: 'claude',
    pkg: '@anthropic-ai/claude-code',
    login: ['auth', 'login'],
    status: {
      args: ['auth', 'status'],
      ok: (o) => {
        try {
          return !!JSON.parse(o).loggedIn;
        } catch {
          return null;
        }
      },
    },
    home: 'https://docs.anthropic.com/en/docs/claude-code',
  },
  {
    id: 'codex',
    pkg: '@openai/codex',
    // device code: a link and a code, no redirect to localhost (works for a machine you are not sitting at)
    login: ['login', '--device-auth'],
    status: { args: ['login', 'status'], ok: (o) => (/not logged in/i.test(o) ? false : /\blogged in\b/i.test(o) ? true : null) },
    home: 'https://github.com/openai/codex',
  },
  {
    id: 'opencode',
    pkg: '@opencode/cli',
    legacy: ['opencode-ai'],
    login: ['auth', 'login'],
    // `auth list` prints one line per stored credential; an empty-state message must not count
    // as one just because it contains words like "stored" or "API".
    status: {
      args: ['auth', 'list'],
      ok: (o) => {
        const clean = o.replace(/\x1b\[[0-9;]*m/g, '');
        if (/\bno\b.{0,40}\b(credentials?|api keys?|providers?)\b/i.test(clean)) return false;
        return /\b(stored|oauth|api)\b/i.test(clean);
      },
    },
    home: 'https://opencode.ai',
  },
];

const PATH_WITH_TOOLS = () => `${TOOLS_BIN}:${dirname(process.execPath)}:${process.env.PATH ?? ''}`;
const run = promisify(execFile);

/** Signed in? true / false / null (cannot tell). */
export async function loginState(id: string, bin: string | null): Promise<{ loggedIn: boolean | null; detail: string }> {
  const spec = TOOL_SPECS.find((t) => t.id === id);
  if (!spec || !bin) return { loggedIn: null, detail: '' };
  try {
    const { stdout, stderr } = await run(bin, spec.status.args, {
      timeout: 15_000,
      cwd: homedir(),
      env: agentEnv({ PATH: PATH_WITH_TOOLS(), NO_COLOR: '1' }),
    });
    const out = `${stdout}\n${stderr}`.trim();
    return { loggedIn: spec.status.ok(out), detail: out.split('\n').find((l) => l.trim())?.slice(0, 160) ?? '' };
  } catch (e: any) {
    const out = `${e.stdout ?? ''}\n${e.stderr ?? ''}`.trim();
    const v = out ? spec.status.ok(out) : null;
    return { loggedIn: v, detail: out.split('\n').find((l) => l.trim())?.slice(0, 160) ?? e.message };
  }
}

export interface ToolJob {
  id: string;
  action: 'install' | 'uninstall';
  state: 'running' | 'ok' | 'error';
  startedAt: number;
  endedAt?: number;
  log: string[];
  error?: string;
}

const jobs = new Map<string, ToolJob>();
export const toolJob = (id: string) => jobs.get(id) ?? null;

/** npm next to the node that runs SelfDrive (nvm, Homebrew, the node image…), else whatever is on PATH. */
function npmBin() {
  const near = join(dirname(process.execPath), process.platform === 'win32' ? 'npm.cmd' : 'npm');
  return existsSync(near) ? near : 'npm';
}

export function runTool(id: string, action: 'install' | 'uninstall', onDone?: () => void): ToolJob {
  const spec = TOOL_SPECS.find((t) => t.id === id);
  if (!spec) throw new Error(t('Bu ajan SelfDrive üzerinden kurulamıyor'));
  if (jobs.get(id)?.state === 'running') throw new Error(t('Bu araç için bir işlem zaten sürüyor'));
  mkdirSync(TOOLS_DIR, { recursive: true });
  const job: ToolJob = { id, action, state: 'running', startedAt: Date.now(), log: [] };
  jobs.set(id, job);
  const steps: string[][] = [];
  if (action === 'install') for (const old of spec.legacy ?? []) steps.push(['uninstall', '-g', '--prefix', TOOLS_DIR, old]);
  const args =
    action === 'install'
      ? // newer npm skips install scripts unless allowed; some CLIs fetch their native binary in postinstall
        ['install', '-g', '--prefix', TOOLS_DIR, '--no-fund', '--no-audit', `--allow-scripts=${spec.pkg}`, `${spec.pkg}@latest`]
      : ['uninstall', '-g', '--prefix', TOOLS_DIR, spec.pkg];
  const push = (chunk: Buffer) => {
    for (const line of String(chunk).split(/\r?\n/)) if (line.trim()) job.log.push(line.slice(0, 400));
    if (job.log.length > 200) job.log.splice(0, job.log.length - 200);
  };
  steps.push(args);
  // A private npm cache per tool: one job finishing must not delete the cache another job is still using.
  // It is removed afterwards so a server does not keep hundreds of MB of tarballs around.
  const cache = join(TOOLS_DIR, `.npm-cache-${id}`);
  for (const a of steps) a.push('--cache', cache);
  let finished = false;
  const finish = (ok: boolean, error?: string) => {
    // A spawn error is followed by `close`; settle the job once and keep the original cause.
    if (finished) return;
    finished = true;
    rmSync(cache, { recursive: true, force: true });
    job.state = ok ? 'ok' : 'error';
    job.endedAt = Date.now();
    if (error) job.error = error;
    onDone?.();
  };
  // run the steps one after another; a failing legacy uninstall is not fatal (it may simply not be there)
  const next = (i: number) => {
    const a = steps[i];
    const last = i === steps.length - 1;
    job.log.push(`$ npm ${a.join(' ')}`);
    const child = spawn(npmBin(), a, {
      env: { ...process.env, PATH: `${dirname(process.execPath)}:${process.env.PATH ?? ''}`, npm_config_update_notifier: 'false' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', push);
    child.stderr.on('data', push);
    let killTimer: NodeJS.Timeout | undefined;
    const timer = setTimeout(() => {
      signalChild(child, 'SIGTERM');
      // A process that ignores SIGTERM must not leave the tool job running forever.
      killTimer = setTimeout(() => signalChild(child, 'SIGKILL'), 5000);
    }, 10 * 60_000);
    child.on('error', (e) => (clearTimeout(timer), clearTimeout(killTimer), finish(false, e.message)));
    child.on('close', (code) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      // A spawn error settles the job before close; close must not start another step or report a second outcome.
      if (finished) return;
      if (!last) return next(i + 1);
      finish(code === 0, code === 0 ? undefined : t('npm {code} koduyla bitti', { code: String(code) }));
    });
  };
  if (action === 'uninstall') {
    next(0);
    return job;
  }
  // Before installing: ask the registry what this package is right now. A deprecated package is refused;
  // one that has not been published for a long time is flagged (it may have moved to another name).
  void (async () => {
    try {
      const { stdout } = await run(npmBin(), ['view', spec.pkg, 'version', 'deprecated', 'time.modified', '--json'], {
        timeout: 30_000,
        env: { ...process.env, PATH: `${dirname(process.execPath)}:${process.env.PATH ?? ''}` },
      });
      const v = JSON.parse(stdout || '{}');
      job.log.push(t('npm: {pkg} en son {version} ({date})', { pkg: spec.pkg, version: v.version ?? '?', date: String(v['time.modified'] ?? '?').slice(0, 10) }));
      if (v.deprecated) return finish(false, t('{pkg} npm\'de kullanımdan kaldırılmış: {reason}', { pkg: spec.pkg, reason: String(v.deprecated).slice(0, 200) }));
      const age = Date.now() - Date.parse(v['time.modified'] ?? '');
      if (age > 90 * 86400_000) job.log.push(t('UYARI: {pkg} {n} günden uzun süredir yayınlanmamış; paket adı değişmiş olabilir.', { pkg: spec.pkg, n: 90 }));
    } catch (e: any) {
      return finish(false, t('npm kayıt defterine ulaşılamadı: {error}', { error: e.message.slice(0, 160) }));
    }
    next(0);
  })();
  return job;
}

/** Was this binary installed by SelfDrive (so it may also remove it)? */
export const isManaged = (bin: string | null) => !!bin && bin.startsWith(TOOLS_BIN + '/');

// ---------------- sign-in terminal ----------------

/**
 * The tool's own sign-in flow in a real terminal on this machine, shown in the browser (also for a paired machine:
 * the messages travel through the relay like everything else). One per tool; output is kept for re-attaching.
 */
interface LoginTerm {
  p: pty.IPty;
  buf: string;
  exit: number | null;
}
const terms = new Map<string, LoginTerm>();

export function loginTerm(id: string) {
  const t = terms.get(id);
  return t ? { running: t.exit === null, exit: t.exit, buffer: t.buf } : null;
}

export function startLogin(id: string, bin: string | null, cols = 100, rows = 28) {
  const spec = TOOL_SPECS.find((t) => t.id === id);
  if (!spec) throw new Error(t('Bu araç için giriş tanımlı değil'));
  if (!bin) throw new Error(t('Önce aracı kur'));
  stopLogin(id);
  // Same terminal bounds as server/shells.ts and PtyAgent: cols x rows is allocated by node-pty/xterm.
  const safeCols = Math.min(Math.max(cols, 20), 300);
  const safeRows = Math.min(Math.max(rows, 5), 100);
  const p = pty.spawn(bin, spec.login, {
    name: 'xterm-256color',
    cols: safeCols,
    rows: safeRows,
    cwd: homedir(),
    env: agentEnv({ TERM: 'xterm-256color', COLORTERM: 'truecolor', PATH: PATH_WITH_TOOLS(), BROWSER: 'echo' }),
  });
  const term: LoginTerm = { p, buf: '', exit: null };
  terms.set(id, term);
  p.onData((data) => {
    term.buf = (term.buf + data).slice(-200_000);
    bus.send({ type: 'tool-term', id, data });
  });
  p.onExit(({ exitCode }) => {
    term.exit = exitCode;
    bus.send({ type: 'tool-term-exit', id, code: exitCode });
  });
  // a sign-in that nobody finishes should not hang around forever
  setTimeout(() => terms.get(id) === term && term.exit === null && term.p.kill(), 30 * 60_000).unref();
  return loginTerm(id);
}

export function stopLogin(id: string) {
  const t = terms.get(id);
  if (t && t.exit === null) t.p.kill();
  terms.delete(id);
}

export function loginInput(id: string, data: string) {
  const t = terms.get(id);
  if (t && t.exit === null) t.p.write(data);
}
export function loginResize(id: string, cols: number, rows: number) {
  const t = terms.get(id);
  if (t && t.exit === null && cols >= 20 && rows >= 5) t.p.resize(Math.min(cols, 300), Math.min(rows, 100));
}
