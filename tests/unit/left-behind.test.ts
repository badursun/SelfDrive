import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'sd-left-'));
process.env.SELFDRIVE_HOME = join(home, 'data');
process.env.SELFDRIVE_PORT = '4392';
const db = await import('../../server/db.ts');
const { runtime, disposeRuntime } = await import('../../server/orchestrator.ts');
const procs = await import('../../server/processes.ts');
const tmp = await import('../../server/tmpfiles.ts');

const settings = () => ({
  heartbeatMin: 0,
  autopilot: false,
  fullAuto: false,
  maxAutoWakes: 0,
  agents: {
    manager: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
    developer: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
    auditor: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
  },
  instructions: { manager: '', developer: '', auditor: '' },
  auditor: false,
  doneChecks: [],
  skills: [],
  wipLimit: 1,
  phaseAdvance: 'ask' as const,
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (what: string, check: () => boolean | Promise<boolean>, ms = 15_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`timed out: ${what}`);
};
const childOf = (pid: number) =>
  execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' })
    .split('\n')
    .map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
    .filter((m): m is RegExpMatchArray => !!m && Number(m[2]) === pid)
    .map((m) => ({ pid: Number(m[1]), command: m[3] }));

test('a browser a dead script left behind stays attributed to its agent and is stopped after the grace period', async () => {
  const p = db.projects.create('left', join(home, 'left'), settings());
  const rt = runtime(p.id) as any;
  const bin = join(home, 'bin');
  mkdirSync(bin, { recursive: true });
  // A stand-in for Chrome: its command line looks like a headless browser and it keeps a child (a renderer).
  const chrome = join(bin, 'chromium');
  writeFileSync(chrome, '#!/bin/sh\nsleep 600 &\nwait\n', { mode: 0o755 });
  // The "verify script": starts the browser and lives on until it is killed (as a timed-out test would be).
  const script = spawn('/bin/sh', ['-c', `"${chrome}" --headless=new --remote-debugging-port=0 & sleep 600`], { stdio: 'ignore' });
  const agent = { pid: () => script.pid ?? null };
  rt.agents.developer = agent;
  const saved = procs.BROWSER_REAP.ms;
  let browserPid = 0;
  try {
    await until('the browser runs under the script', () => {
      browserPid = childOf(script.pid!).find((c) => c.command.includes('chromium'))?.pid ?? 0;
      return browserPid > 0 && childOf(browserPid).length > 0;
    });
    await procs.collectProcesses();
    assert.equal(procs.leftBehind(p.id).length, 0, 'control: while the script runs, its browser is not left behind');
    assert.equal(procs.processOwner(browserPid), p.id);

    procs.BROWSER_REAP.ms = 60 * 60_000;
    script.kill('SIGKILL');
    await until('the script is gone', () => !alive(script.pid!));
    await procs.collectProcesses();
    // The script's own `sleep` is orphaned too; the browser is one entry with its child summed in.
    const left = procs.leftBehind(p.id);
    const browser = left.filter((l) => l.pid === browserPid);
    assert.equal(browser.length, 1, `the orphaned browser is listed once: ${JSON.stringify(left)}`);
    assert.ok(!left.some((l) => childOf(browserPid).some((c) => c.pid === l.pid)), 'its child is not a separate entry');
    assert.equal(browser[0].role, 'developer');
    assert.equal(browser[0].kind, 'browser');
    assert.ok(browser[0].procs >= 2, 'its renderer counts with it');
    assert.equal(left.find((l) => l.pid !== browserPid)?.reapAt, null, 'the orphaned non-browser is not scheduled to stop');
    assert.equal(procs.processOwner(browserPid), p.id, 'still owned by the project, so the user can stop it');
    assert.ok(rt.snapshot('manager').includes(`pid ${browserPid} browser from the developer`), 'the manager sees it in its status');
    assert.ok(alive(browserPid), 'not stopped before the grace period');

    procs.BROWSER_REAP.ms = 0;
    await procs.collectProcesses();
    await until('the browser is stopped', () => !alive(browserPid));
    const ev = db.events.list(p.id).map((e: any) => e.text).join('\n');
    assert.match(ev, new RegExp(`stopped a headless browser the developer left behind \\(pid ${browserPid}`));
  } finally {
    procs.BROWSER_REAP.ms = saved;
    script.kill('SIGKILL');
    if (browserPid && alive(browserPid)) process.kill(browserPid, 'SIGKILL');
    procs.stopLeft(p.id);
    rt.agents.developer = null;
    await disposeRuntime(p.id);
  }
});

test('a left-behind server is listed but not stopped by itself; stopLeft stops it', async () => {
  const p = db.projects.create('left-server', join(home, 'left-server'), settings());
  const rt = runtime(p.id) as any;
  const script = spawn('/bin/sh', ['-c', 'sleep 601 & sleep 600'], { stdio: 'ignore' });
  rt.agents.developer = { pid: () => script.pid ?? null };
  const saved = procs.BROWSER_REAP.ms;
  let serverPid = 0;
  try {
    await until('the child runs', () => (serverPid = childOf(script.pid!).find((c) => c.command.includes('601'))?.pid ?? 0) > 0);
    await procs.collectProcesses();
    script.kill('SIGKILL');
    await until('the script is gone', () => !alive(script.pid!));
    procs.BROWSER_REAP.ms = 0;
    await procs.collectProcesses();
    // Both sleeps outlive the shell (the script's own and the "server" it started).
    const left = procs.leftBehind(p.id);
    assert.deepEqual(left.find((l) => l.pid === serverPid)?.reapAt, null, 'not a browser: kept, with no automatic stop');
    assert.equal(left.length, 2);
    await procs.collectProcesses();
    assert.ok(alive(serverPid), 'SelfDrive does not stop a non-browser by itself');
    assert.equal(procs.stopLeft(p.id), 2);
    await until('stopLeft stops it', () => !alive(serverPid));
  } finally {
    procs.BROWSER_REAP.ms = saved;
    script.kill('SIGKILL');
    if (serverPid && alive(serverPid)) process.kill(serverPid, 'SIGKILL');
    procs.stopLeft(p.id);
    rt.agents.developer = null;
    await disposeRuntime(p.id);
  }
});

test('automation browsers are told apart from the user browser and from other programs', () => {
  assert.ok(procs.isAutomationBrowser('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless=new --remote-debugging-port=0 --user-data-dir=/x'));
  assert.ok(procs.isAutomationBrowser('/home/u/.cache/ms-playwright/chromium_headless_shell-1200/chrome-linux/headless_shell --remote-debugging-pipe'));
  assert.ok(!procs.isAutomationBrowser('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'), 'the user browser has no automation flags');
  assert.ok(!procs.isAutomationBrowser('node vite.js --headless'), 'a flag alone does not make a browser');
});

test("the agents' temporary folder: idle entries go, entries a running process names stay", () => {
  const id = 'tmp-proj';
  const env = tmp.projectTmpEnv(id);
  const dir = tmp.projectTmpDir(id);
  assert.equal(env.TMPDIR, `${dir}/`);
  const old = Date.now() / 1000 - 3 * 86400;
  for (const name of ['old-profile', 'old-in-use', 'fresh']) {
    mkdirSync(join(dir, name, 'Default'), { recursive: true });
    writeFileSync(join(dir, name, 'Default', 'Prefs'), 'x');
  }
  for (const name of ['old-profile', 'old-in-use']) {
    utimesSync(join(dir, name, 'Default', 'Prefs'), old, old);
    utimesSync(join(dir, name, 'Default'), old, old);
    utimesSync(join(dir, name), old, old);
  }
  const commands = [`/x/chrome --headless --user-data-dir=${join(dir, 'old-in-use')}`];
  assert.deepEqual(tmp.staleTmp(id, commands), ['old-profile']);
  assert.equal(tmp.removeTmp(id, ['old-profile', '../escape', '']), 1, 'only plain entry names are removed');
  assert.ok(!existsSync(join(dir, 'old-profile')));
  assert.ok(existsSync(join(dir, 'old-in-use')) && existsSync(join(dir, 'fresh')));
  rmSync(dir, { recursive: true, force: true });
});

test('a profile named through the published TMPDIR is not mistaken for stale', (t) => {
  const id = 'tmp-tmpdir-ref';
  const dir = tmp.projectTmpDir(id);
  const env = tmp.projectTmpEnv(id);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(env.TMPDIR, `${dir}/`);

  const old = Date.now() / 1000 - 3 * 86400;
  for (const name of ['idle', 'in-use-path', 'in-use-tmpdir']) {
    mkdirSync(join(dir, name, 'Default'), { recursive: true });
    writeFileSync(join(dir, name, 'Default', 'Prefs'), 'x');
    for (const p of [join(dir, name, 'Default', 'Prefs'), join(dir, name, 'Default'), join(dir, name)]) utimesSync(p, old, old);
  }
  // $TMPDIR/<entry> is the natural way to name an entry, and the published value ends in a slash: dir//entry.
  const commands = [
    `/x/chrome --headless --user-data-dir=${join(dir, 'in-use-path')}`,
    `/x/chrome --headless --user-data-dir=${env.TMPDIR}/in-use-tmpdir`,
  ];
  const stale = tmp.staleTmp(id, commands).sort();
  assert.deepEqual(stale, ['idle'], 'both running profiles stay, only the untouched one goes');
  assert.equal(tmp.removeTmp(id, stale), 1);
  assert.ok(existsSync(join(dir, 'in-use-tmpdir')), 'the doubled slash must not make a live profile stale');
});

test('an entry whose name only prefixes a running path is stale', (t) => {
  const id = 'tmp-prefix-ref';
  const dir = tmp.projectTmpDir(id);
  tmp.projectTmpEnv(id);
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const old = Date.now() / 1000 - 3 * 86400;
  for (const name of ['idle', 'profile', 'profile-extra', 'in-use']) {
    mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, name, 'Prefs'), 'x');
    for (const p of [join(dir, name, 'Prefs'), join(dir, name)]) utimesSync(p, old, old);
  }
  // Control: naming one entry protects only that entry.
  const control = tmp.staleTmp(id, [`/x/chrome --user-data-dir=${join(dir, 'in-use')}`]).sort();
  assert.deepEqual(control, ['idle', 'profile', 'profile-extra'], 'control: only the named entry stays');
  // Target: a path ending in "-extra" does not mention the shorter, unrelated "profile" entry.
  const stale = tmp.staleTmp(id, [`/x/chrome --user-data-dir=${join(dir, 'profile-extra')}`]).sort();
  assert.deepEqual(stale, ['idle', 'in-use', 'profile'], 'a longer sibling path must not protect a prefix-named entry');
});
