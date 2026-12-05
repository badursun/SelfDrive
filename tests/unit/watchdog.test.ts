import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'sd-watchdog-'));
process.env.SELFDRIVE_HOME = join(home, 'data');
process.env.SELFDRIVE_PORT = '4391';

const db = await import('../../server/db.ts');
const { runtime } = await import('../../server/orchestrator.ts');
const { startWatchdog, watchdogState } = await import('../../server/watchdog.ts');

/** The "Uzun süren işler" check's level. */
const toolsLevel = () => watchdogState().checks.find((c) => c.id === 'tools')?.level;

test('the tools check keeps the worst level when another long call starts', async () => {
  // The watchdog decides on its own timers; capture them so the test drives the ticks itself
  // instead of waiting for wall-clock time (node --test keeps using the real timers).
  let timers: (() => void)[] = [];
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const tick = async () => {
    assert.ok(timers.length > 0, 'the watchdog scheduled a tick');
    timers.shift()!();
    await new Promise((r) => setImmediate(r)); // let the tick settle and schedule the next one
  };
  globalThis.setTimeout = ((fn: () => void) => {
    timers.push(fn);
    return { unref() {} };
  }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = (() => {}) as unknown as typeof clearTimeout;

  try {
    const repo = join(home, 'repo');
    mkdirSync(repo, { recursive: true });
    const project = db.projects.create('Watchdog', repo, {});
    db.globalSettings.set({
      ...db.globalSettings.get(),
      // thresholds at zero: a long call escalates on its second sighting; autoKillMin 0 keeps
      // the full-auto kill branch out of this test
      watchdog: { enabled: true, toolWarnMin: 0, toolAlertMin: 0, autoKillMin: 0, memoryPause: false },
    });

    const rt = runtime(project.id);
    // The bus broadcast is UI side-effect machinery and needs runtime state only startAgent()
    // creates; it cannot affect the level computed here.
    rt.broadcastStatus = () => {};
    const fakeAgent = () => ({
      state: 'working',
      tool: { name: 'bash', detail: 'npm test', since: Date.now() - 3_600_000 },
      canSteer: false,
      approvals: new Map(),
    });
    rt.agents.manager = fakeAgent() as any;

    startWatchdog();

    await tick();
    assert.equal(toolsLevel(), 'watch', 'a first-sighted long call reports watch');

    await tick();
    assert.equal(toolsLevel(), 'alert', 'a call past toolAlertMin escalates to alert');

    // A second agent starts a brand-new long call while the first is still escalated.
    rt.agents.developer = fakeAgent() as any;
    await tick();
    assert.equal(toolsLevel(), 'alert', 'a newly started long call does not downgrade an existing alert');
  } finally {
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
    timers = [];
  }
});
