import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, mock, test } from 'node:test';

// A limit lifts when the provider says so. Two windows can be exhausted at once (Claude's weekly
// window and its session window), and the CLI names whichever it noticed - or names none at all. The
// recorded expiry must therefore only ever move later: the project's pause already keeps the later
// reset, so the recorded expiry that the usage bars and the watchdog read must agree with it.
//
// db.ts opens the database at import time, so this file owns its home.
const DAY = 86_400_000;
const fixedNow = 1_800_000_000_000;
const root = mkdtempSync(join(tmpdir(), 'sd-usage-expiry-'));
const home = join(root, 'home');
mkdirSync(home, { recursive: true });
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

const db = await import('../../server/db.ts');
const orchestrator = await import('../../server/orchestrator.ts');
const { usageView } = await import('../../server/usage.ts');

mock.timers.enable({ apis: ['Date', 'setTimeout'], now: fixedNow });

const settings = {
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
};

const settle = () => new Promise((resolve) => setImmediate(resolve));
const expiryOf = (provider: string) => usageView().find((u) => u.provider === provider)?.limitedUntil;

const projects: string[] = [];
after(async () => {
  // Dispose the runtimes first: they own timers that the mocked clock would otherwise freeze.
  for (const id of projects) await orchestrator.disposeRuntime(id);
  mock.timers.reset();
  rmSync(root, { recursive: true, force: true });
});

test('the recorded limit expiry only ever moves later and agrees with the pause', async () => {
  const project = db.projects.create('Usage expiry', join(root, 'repo'), settings);
  projects.push(project.id);
  const rt = orchestrator.runtime(project.id);

  const weeklyReset = fixedNow + 5 * DAY; // the weekly window: work can only resume then
  const sessionReset = fixedNow + 2 * 3600_000; // a nearer window the CLI also mentions
  const laterReset = fixedNow + 10 * DAY;

  // The provider reports the weekly reset: both the pause and the recorded expiry follow it.
  rt.onLimit('developer', { provider: 'claude', text: 'weekly limit reached', resetsAt: weeklyReset });
  await settle();
  assert.equal(db.projects.get(project.id)?.hold?.resumeAt, weeklyReset + 90_000, 'control: the pause waits for the weekly reset');
  assert.equal(expiryOf('claude'), weeklyReset + 90_000, 'control: the recorded expiry follows the weekly reset');

  // The next failure names a nearer window. The pause keeps the later reset (an existing limit only
  // moves when this reset is later) - the recorded expiry must not claim work resumes earlier.
  rt.onLimit('developer', { provider: 'claude', text: 'session limit reached', resetsAt: sessionReset });
  await settle();
  assert.equal(db.projects.get(project.id)?.hold?.resumeAt, weeklyReset + 90_000, 'control: the pause still waits for the weekly reset');
  assert.equal(expiryOf('claude'), weeklyReset + 90_000, 'the recorded limit expiry must not move earlier than the reset already known');

  // A later reset still moves both forward.
  rt.onLimit('developer', { provider: 'claude', text: 'monthly limit reached', resetsAt: laterReset });
  await settle();
  assert.equal(db.projects.get(project.id)?.hold?.resumeAt, laterReset + 90_000, 'control: a later reset moves the pause forward');
  assert.equal(expiryOf('claude'), laterReset + 90_000, 'control: a later reset moves the recorded expiry forward');
});

test('a limit report without a reset time does not shorten the known expiry', async () => {
  const project = db.projects.create('Unknown reset', join(root, 'repo2'), settings);
  projects.push(project.id);
  const rt = orchestrator.runtime(project.id);

  const weeklyReset = fixedNow + 5 * DAY;
  const earlierReset = fixedNow + 60_000;
  const laterReset = fixedNow + 7 * DAY;

  rt.onLimit('developer', { provider: 'codex', text: 'weekly limit reached', resetsAt: weeklyReset });
  await settle();
  assert.equal(expiryOf('codex'), weeklyReset + 90_000, 'control: the recorded expiry follows the known reset');

  // No reset time in the report: the pause falls back to 30 minutes, but the recorded expiry must
  // keep the later reset that is already known.
  rt.onLimit('developer', { provider: 'codex', text: 'usage limit reached', resetsAt: null });
  await settle();
  assert.equal(expiryOf('codex'), weeklyReset + 90_000, 'an unknown reset must not shorten the known expiry');

  // An earlier reset named by the CLI does not shorten the wait either.
  rt.onLimit('developer', { provider: 'codex', text: 'session limit reached', resetsAt: earlierReset });
  await settle();
  assert.equal(expiryOf('codex'), weeklyReset + 90_000, 'an earlier reset must not shorten the known expiry');

  // A later reset still moves the recorded expiry forward.
  rt.onLimit('developer', { provider: 'codex', text: 'monthly limit reached', resetsAt: laterReset });
  await settle();
  assert.equal(expiryOf('codex'), laterReset + 90_000, 'a later reset moves the recorded expiry forward');
});
