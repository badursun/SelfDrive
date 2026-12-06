import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, mock, test } from 'node:test';
import type { ProjectSettings } from '../../server/types.ts';

const DAY = 86400_000;
const MAX_TIMER = 2 ** 31 - 1;
const fixedNow = 1_800_000_000_000;
const root = mkdtempSync(join(tmpdir(), 'sd-hold-resume-'));
const home = join(root, 'home');
const saved: Record<string, string | undefined> = {
  HOME: process.env.HOME,
  SELFDRIVE_HOME: process.env.SELFDRIVE_HOME,
  SELFDRIVE_PORT: process.env.SELFDRIVE_PORT,
};
mkdirSync(home, { recursive: true });
process.env.HOME = home;
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

mock.timers.enable({ apis: ['Date', 'setTimeout'], now: fixedNow });

const settings: ProjectSettings = {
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
  phaseAdvance: 'ask',
};

const projectIds: string[] = [];
let disposeRuntime: ((id: string) => Promise<void>) | null = null;
after(async () => {
  try {
    if (disposeRuntime) for (const id of projectIds) await disposeRuntime(id);
  } finally {
    mock.timers.reset();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(root, { recursive: true, force: true });
  }
});

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

test('a usage-limit pause longer than Node’s timer cap resumes only at the stored reset', async () => {
  const db = await import('../../server/db.ts');
  const { updateCodex } = await import('../../server/usage.ts');
  const orchestrator = await import('../../server/orchestrator.ts');
  disposeRuntime = orchestrator.disposeRuntime;

  const long = db.projects.create('monthly-limit', join(root, 'monthly'), settings);
  const short = db.projects.create('short-limit', join(root, 'short'), settings);
  projectIds.push(long.id, short.id);

  const monthlyReset = fixedNow + 30 * DAY;
  const resumeAt = monthlyReset + 90_000;
  updateCodex({
    planType: 'pro',
    primary: { usedPercent: 100, windowDurationMins: 43200, resetsAt: monthlyReset / 1000 },
    secondary: { usedPercent: 0, windowDurationMins: null, resetsAt: null },
  });

  orchestrator.runtime(long.id).onLimit('developer', { provider: 'codex', text: 'usage limit reached', resetsAt: null });
  await settle();
  const longHold = db.projects.get(long.id)?.hold;
  assert.ok(longHold, 'control: a provider limit pauses the project');
  assert.equal(longHold.resumeAt, resumeAt, 'control: the monthly rate-limit reset sets the stored resume time');

  orchestrator.runtime(short.id).onLimit('developer', { provider: 'codex', text: 'usage limit reached', resetsAt: fixedNow + 60_000 });
  await settle();
  assert.ok(db.projects.get(short.id)?.hold, 'control: a short provider limit also pauses the project');

  mock.timers.tick(151_000);
  await settle();
  assert.equal(db.projects.get(short.id)?.hold, null, 'control: a short pause resumes at its own reset');
  assert.ok(db.projects.get(long.id)?.hold, 'control: a monthly pause is still held before the 32-bit cap');

  mock.timers.tick(MAX_TIMER - 151_000);
  await settle();
  assert.ok(
    db.projects.get(long.id)?.hold,
    `FAIL: the clamped ${MAX_TIMER} ms timer resumed the project at ${Date.now()}, before its ${resumeAt} monthly reset`,
  );

  await orchestrator.disposeRuntime(long.id);
  const restarted = orchestrator.runtime(long.id);
  assert.ok(restarted.project.hold, 'control: a daemon restart reloads the stored hold');

  mock.timers.tick(resumeAt - Date.now() + 1000);
  await settle();
  assert.equal(db.projects.get(long.id)?.hold, null, 'FAIL: the restarted project never resumed at the actual monthly reset');

  console.log('PASS: a long usage-limit pause survives the timer cap and resumes at the stored reset');
});
