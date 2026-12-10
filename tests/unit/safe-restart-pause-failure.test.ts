import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'sd-safe-restart-pause-failure-'));
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4399';

const db = await import('../../server/db.ts');
const { runtime, disposeRuntime } = await import('../../server/orchestrator.ts');
const { safeRestart, updateState } = await import('../../server/safeRestart.ts');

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
const agent = () => ({
  state: 'idle',
  canSteer: true,
  approvals: new Map(),
  pid: () => 0,
  send: async () => {},
  stop: async () => {},
  status: () => ({}),
});

test('a failed safe restart restores projects paused by that attempt', async () => {
  const pre = db.projects.create('pre-held', mkdtempSync(join(tmpdir(), 'sd-pre-held-')), settings);
  db.projects.setHold(pre.id, { state: 'paused', since: Date.now(), interrupted: [], reason: 'user', resumeAt: null, note: null });
  const first = db.projects.create('first-pause', mkdtempSync(join(tmpdir(), 'sd-first-pause-')), settings);
  const failing = db.projects.create('failing-pause', mkdtempSync(join(tmpdir(), 'sd-failing-pause-')), settings);

  const rtPre = runtime(pre.id);
  const rtFirst = runtime(first.id);
  const rtFailing = runtime(failing.id);
  rtPre.agents.manager = agent();
  rtFirst.agents.manager = agent();
  rtFailing.agents.manager = agent();
  rtFailing.hold = async () => { throw new Error('pause refused'); };

  try {
    await assert.rejects(() => safeRestart({ restart: async () => {} }), /pause refused/);
    assert.ok(db.projects.get(pre.id).hold, 'control: a pre-existing user pause survives a failed safe restart');
    assert.equal(db.projects.get(first.id).hold, null, 'the attempt must restore a project it paused');
    assert.equal(updateState().phase, 'idle');
    assert.equal(existsSync(join(home, 'restart-plan.json')), false);
  } finally {
    await disposeRuntime(pre.id);
    await disposeRuntime(first.id);
    await disposeRuntime(failing.id);
  }
});
