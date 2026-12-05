import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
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

test('a backup return with pending settings restarts the role exactly once', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const ids: string[] = [];
  try {
    const link = settings().agents.manager;
    const withFallback = () => ({
      ...settings(),
      agents: { ...settings().agents, manager: { ...link, fallbacks: [{ ...link, permission: 'read-only' }] } },
    });
    const cases = [
      { name: 'return only', opts: withFallback(), linkIdx: 1, pending: false },
      { name: 'restart only', opts: settings(), linkIdx: 0, pending: true },
      { name: 'both', opts: withFallback(), linkIdx: 1, pending: true },
    ];
    const calls: string[][] = [];
    for (const c of cases) {
      const path = join(home, c.name.replace(/\s+/g, '-'));
      mkdirSync(path, { recursive: true });
      const p = db.projects.create(c.name, path, c.opts);
      ids.push(p.id);
      const rt = runtime(p.id) as any;
      const seen: string[] = [];
      rt.restartAgent = async (role: string) => {
        seen.push(role);
        rt.pendingRestart[role] = false;
      };
      rt.pump = async () => {};
      rt.scheduleDrive = () => {};
      rt.checkHold = () => {};
      rt.linkIdx.manager = c.linkIdx;
      rt.pendingRestart.manager = c.pending;
      calls.push(seen);
      await rt.onTurnEnd('manager', { lastMessage: null, reason: 'test' });
    }

    mock.timers.tick(1600);
    for (let i = 0; i < 20; i++) await Promise.resolve();

    assert.deepEqual(calls[0], ['manager'], 'control: backup return restarts once');
    assert.deepEqual(calls[1], ['manager'], 'control: pending settings restart once');
    assert.deepEqual(calls[2], ['manager'], `combined case restarted ${calls[2].length} times`);
  } finally {
    mock.timers.reset();
    for (const id of ids) await disposeRuntime(id);
  }
});
