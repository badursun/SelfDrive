import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import util from 'node:util';

const home = mkdtempSync(join(tmpdir(), 'sd-watchdog-memory-'));
mkdirSync(home, { recursive: true });
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

const require = createRequire(import.meta.url);
const cp = require('node:child_process');
const realExecFile = cp.execFile;
const realNow = Date.now;
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;

let pressure = 4;
let now = 1_800_000_000_000;
const timers: { fn: () => void; ms: number }[] = [];

const metricOutput = (file: unknown): string => {
  const path = String(file);
  if (path === '/usr/bin/vm_stat')
    return 'page size of 4096\nPages active: 1\nPages wired down: 1\nPages occupied by compressor: 1\n';
  if (path === '/usr/sbin/sysctl') return `${pressure}\nvm.swapusage: used = 0.00M\n`;
  if (path === '/bin/ps') return '';
  if (path === '/bin/df') return 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1000000 100000 900000 10% /\n';
  return '';
};

const fakeExecFile: any = (file: unknown, _args: unknown, opts: unknown, cb: unknown) => {
  const done = (typeof opts === 'function' ? opts : cb) as ((err: null, stdout: string, stderr: string) => void) | undefined;
  done?.(null, metricOutput(file), '');
  return {};
};
fakeExecFile[util.promisify.custom] = async (file: unknown) => ({ stdout: metricOutput(file), stderr: '' });
cp.execFile = fakeExecFile;
syncBuiltinESMExports();

Date.now = () => now;
globalThis.setTimeout = ((fn: () => void, ms: number) => {
  timers.push({ fn, ms: Number(ms) || 0 });
  return { unref() {} };
}) as unknown as typeof setTimeout;
globalThis.clearTimeout = (() => {}) as unknown as typeof clearTimeout;

const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};
const fire = async (kind: 'metrics' | 'watchdog') => {
  const matches = (ms: number) => (kind === 'metrics' ? ms === 5000 : ms === 8000 || ms === 20000);
  const i = timers.findIndex((t) => matches(t.ms));
  assert.ok(i >= 0, `${kind} timer was scheduled`);
  const [timer] = timers.splice(i, 1);
  timer.fn();
  await settle();
};

test('memory-pause recovery needs a continuous three-minute normal-pressure window', async () => {
  let repo = '';
  const extraRepos: string[] = [];
  try {
    const db = await import('../../server/db.ts');
    const orchestrator = await import('../../server/orchestrator.ts');
    const sysmetrics = await import('../../server/sysmetrics.ts');
    const { startWatchdog } = await import('../../server/watchdog.ts');

    db.globalSettings.set({
      ...db.globalSettings.get(),
      watchdog: { enabled: true, toolWarnMin: 600, toolAlertMin: 600, autoKillMin: 0, memoryPause: true },
    });
    repo = mkdtempSync(join(tmpdir(), 'sd-watchdog-memory-repo-'));
    const project = db.projects.create('Watchdog memory', repo, {});
    const rt = orchestrator.runtime(project.id);
    let holdCalls = 0;
    let unholdCalls = 0;
    rt.isActive = () => true;
    rt.hold = async () => {
      holdCalls++;
      (rt.project as any).hold = { state: 'paused', since: Date.now(), interrupted: [], reason: 'memory', resumeAt: null, note: null };
    };
    rt.unhold = async () => {
      unholdCalls++;
      (rt.project as any).hold = null;
    };

    sysmetrics.startMetrics();
    await settle();
    startWatchdog();

    const sample = async (value: number, advanceMs = 0) => {
      now += advanceMs;
      pressure = value;
      await fire('metrics');
      await fire('watchdog');
    };
    const pauseAgain = async () => {
      await sample(4, 1_000);
      await sample(4, 16_000);
      assert.equal((rt.project as any).hold?.reason, 'memory', 'critical pressure must pause the project');
    };

    // The watchdog pauses after sustained critical pressure.
    await sample(4);
    await sample(4, 16_000);
    assert.equal(holdCalls, 1);
    assert.equal((rt.project as any).hold?.reason, 'memory');

    // Control: an uninterrupted normal window resumes the project.
    await sample(1, 1_000);
    await sample(1, 3 * 60_000 + 1_000);
    assert.equal(unholdCalls, 1, 'a continuous normal window must resume the project');
    assert.equal((rt.project as any).hold, null);

    // Boundary and secondary branch: unknown (0) and warning (2) pressure both break the calm window.
    for (const nonNormal of [0, 2]) {
      await pauseAgain();
      const before = unholdCalls;
      await sample(1, 60_000);
      await sample(nonNormal, 60_000);
      await sample(1, 60_000);
      await sample(1, 61_000);
      assert.equal(
        unholdCalls,
        before,
        `FAIL: pressure ${nonNormal} interrupted the calm window, but the watchdog resumed after only 61 s of normal pressure`,
      );
      assert.equal((rt.project as any).hold?.reason, 'memory', `FAIL: pressure ${nonNormal} lifted the memory pause too early`);

      // A genuinely continuous normal window still recovers.
      await sample(1, 120_000);
      assert.equal(unholdCalls, before + 1, 'a full continuous normal window must still resume the project');
    }
    assert.equal(holdCalls, 3);

    // A project deleted while memory-held must not abort recovery of the others.
    await orchestrator.disposeRuntime(rt.project.id);
    db.projects.remove(rt.project.id);
    const makeHeld = (name: string) => {
      const path = mkdtempSync(join(tmpdir(), `sd-watchdog-${name}-`));
      extraRepos.push(path);
      const p = db.projects.create(name, path, {});
      const held = orchestrator.runtime(p.id);
      const calls = { hold: 0, unhold: 0 };
      held.isActive = () => true;
      held.hold = async () => {
        calls.hold++;
        held.project.hold = { state: 'paused', since: Date.now(), interrupted: [], reason: 'memory', resumeAt: null, note: null };
      };
      held.unhold = async () => {
        calls.unhold++;
        held.project.hold = null;
      };
      return { p, calls };
    };
    // The deleted project is remembered first, so recovery reaches it before the survivor.
    const doomed = makeHeld('doomed');
    const survivor = makeHeld('survivor');
    await sample(4, 1_000);
    await sample(4, 16_000);
    assert.equal(doomed.calls.hold, 1, 'control: the project to delete was memory-held');
    assert.equal(survivor.calls.hold, 1, 'control: the survivor was memory-held');
    await orchestrator.disposeRuntime(doomed.p.id);
    db.projects.remove(doomed.p.id);
    await sample(1, 1_000);
    await sample(1, 3 * 60_000 + 1_000);
    assert.equal(survivor.calls.unhold, 1, 'FAIL: deleting one memory-held project must not prevent another from recovering');
  } finally {
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
    Date.now = realNow;
    cp.execFile = realExecFile;
    syncBuiltinESMExports();
    rmSync(home, { recursive: true, force: true });
    if (repo) rmSync(repo, { recursive: true, force: true });
    for (const path of extraRepos) rmSync(path, { recursive: true, force: true });
  }
});
