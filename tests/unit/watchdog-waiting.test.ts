import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'sd-watchdog-waiting-'));
process.env.SELFDRIVE_HOME = join(home, 'data');
process.env.SELFDRIVE_PORT = '4391';

const db = await import('../../server/db.ts');
const { runtime } = await import('../../server/orchestrator.ts');
const { startWatchdog, watchdogState } = await import('../../server/watchdog.ts');

test('one long tool call is asked about once, even across an approval prompt', async () => {
  // The watchdog runs on its own timers; capture them so the test drives the ticks itself.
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
    const project = db.projects.create('Watchdog waiting', repo, {});
    db.globalSettings.set({
      ...db.globalSettings.get(),
      // Long at once, but the alert threshold stays out of reach, so the only step that can run is
      // the "ask the agent" one; autoKillMin 0 keeps the full-auto kill branch out of this test.
      watchdog: { enabled: true, toolWarnMin: 0, toolAlertMin: 600, autoKillMin: 0, memoryPause: false },
    });

    const rt = runtime(project.id);
    // UI side-effect machinery needing state only startAgent() creates; it cannot affect the bookkeeping.
    rt.broadcastStatus = () => {};
    const agent = {
      state: 'working',
      tool: { name: 'bash', detail: 'npm test', since: Date.now() - 3_600_000 },
      canSteer: false,
      approvals: new Map(),
      status: () => ({}),
    };
    rt.agents.developer = agent as any;

    // The watchdog's own public history: with these thresholds only the "ask the agent" step acts,
    // once per tool call. (Language-independent: the action text is translated.)
    const asked = () => watchdogState().actions.length;

    startWatchdog();

    await tick();
    assert.equal(asked(), 1, 'the first sighting asks the agent once');

    agent.state = 'waiting'; // an approval prompt is open: the same call is mid-turn
    await tick();
    assert.equal(asked(), 1, 'no new question while the human is being asked');

    agent.state = 'working'; // answered; the same call keeps running
    await tick();
    assert.equal(asked(), 1, 'the same tool call is asked about once, not once per state change');

    // Control: a call that really finished, then a new one, is asked about again.
    agent.tool = null as any;
    await tick();
    agent.tool = { name: 'bash', detail: 'sleep 900', since: Date.now() - 3_600_000 - 1234 } as any;
    await tick();
    assert.equal(asked(), 2, 'a genuinely new tool call is asked about again');
  } finally {
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
    timers = [];
  }
});

test.after(() => rmSync(home, { recursive: true, force: true }));
