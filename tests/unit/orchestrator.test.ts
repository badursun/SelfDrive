import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'sd-orchestrator-'));
process.env.SELFDRIVE_HOME = join(home, 'data');
process.env.SELFDRIVE_PORT = '4391';

const db = await import('../../server/db.ts');
const { runtime, disposeRuntime } = await import('../../server/orchestrator.ts');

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

test('deleting a held project cancels its auto-resume timer', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const target = db.projects.create('target', '/tmp/target', settings());
    const control = db.projects.create('control', '/tmp/control', settings());

    await runtime(target.id).hold(false, { reason: 'limit', resumeAt: Date.now() + 1000, alsoResume: ['manager'] });
    await runtime(control.id).hold(false, { reason: 'limit', resumeAt: Date.now() + 1000, alsoResume: ['manager'] });
    const targetBefore = db.events.list(target.id).length;
    const controlBefore = db.events.list(control.id).length;

    await disposeRuntime(target.id);
    db.projects.remove(target.id);
    assert.equal(db.projects.get(target.id), null, 'setup: target project must be deleted');

    mock.timers.tick(1100);
    await Promise.resolve();

    assert.equal(db.events.list(target.id).length, 0, 'deleted project must have no events after cascade');
    assert.equal(db.projects.get(control.id)?.hold, null, 'control: live project should auto-resume');
    assert.ok(db.events.list(control.id).length > controlBefore, 'control: live project should write resume events');
  } finally {
    mock.timers.reset();
  }
});
