import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'sd-orchestrator-'));
process.env.SELFDRIVE_HOME = join(home, 'data');
process.env.SELFDRIVE_PORT = '4391';

const db = await import('../../server/db.ts');
const { AgentRuntime } = await import('../../server/agents/base.ts');
const { runtime, disposeRuntime } = await import('../../server/orchestrator.ts');

class IdleAgent extends AgentRuntime {
  canSteer = false;
  transport = 'idle-proof';

  constructor(host: any, config: any) {
    super(host, config);
    this.state = 'idle';
  }
  async start() {}
  async stop() {}
  async send(_text: string) {}
  async interrupt() {}
  async compact() {}
  pid(): number | null {
    return null;
  }
}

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

test('a disabled auditor cannot be started', async () => {
  const adapterFile = join(process.env.SELFDRIVE_HOME!, 'adapters.json');
  const hadAdapterFile = existsSync(adapterFile);
  const previousAdapters = hadAdapterFile ? readFileSync(adapterFile, 'utf8') : null;
  mkdirSync(process.env.SELFDRIVE_HOME!, { recursive: true });
  writeFileSync(adapterFile, JSON.stringify([{ id: 'sleep-adapter', name: 'Sleep', terminal: { command: 'sleep', args: ['30'] }, models: [] }]));
  const ids: string[] = [];
  const auditorSettings = (auditor: boolean) => ({
    ...settings(),
    agents: {
      manager: { adapter: 'sleep-adapter', model: null, effort: null, permission: 'auto' },
      developer: { adapter: 'sleep-adapter', model: null, effort: null, permission: 'auto' },
      auditor: { adapter: 'sleep-adapter', model: null, effort: null, permission: 'auto' },
    },
    auditor,
  });
  const make = async (name: string, auditor: boolean) => {
    const path = join(home, name);
    mkdirSync(path, { recursive: true });
    const p = db.projects.create(name, path, auditorSettings(auditor));
    ids.push(p.id);
    return runtime(p.id);
  };

  try {
    const control = await make('auditor-enabled-control', true);
    await control.startAgent('auditor');
    assert.ok(control.agents.auditor, 'control: an enabled auditor starts');

    const target = await make('auditor-disabled-target', false);
    let refused = false;
    try {
      await target.startAgent('auditor');
    } catch {
      refused = true;
    }
    assert.equal(refused, true, 'a disabled auditor must refuse to start');
    assert.equal(target.agents.auditor, undefined, 'no auditor process may exist while disabled');
  } finally {
    for (const id of ids) await disposeRuntime(id);
    if (hadAdapterFile) writeFileSync(adapterFile, previousAdapters!);
    else if (existsSync(adapterFile)) unlinkSync(adapterFile);
  }
});

test('a settings restart deferred at turn end waits through a pause and runs on resume', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const ids: string[] = [];
  const deferredSettings = (instructions = '') => ({
    ...settings(),
    agents: {
      manager: { adapter: 'missing-adapter-proof', model: null, effort: null, permission: 'auto' },
      developer: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
      auditor: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
    },
    instructions: { manager: instructions, developer: '', auditor: '' },
  });
  const fakeAgent = () => ({
    state: 'working',
    canSteer: true,
    approvals: new Map(),
    pid: () => 999999,
    send: async () => {},
    stop: async () => {},
    status: () => ({}),
  });
  const setup = async (name: string) => {
    const p = db.projects.create(name, join(home, name), deferredSettings());
    ids.push(p.id);
    const rt = runtime(p.id) as any;
    rt.broadcastStatus = () => {};
    rt.broadcastRuntime = () => {};
    rt.scheduleDrive = () => {};
    rt.agents.manager = fakeAgent();
    await rt.updateSettings(deferredSettings('changed while working'));
    assert.equal(rt.pendingRestart.manager, true, 'setup: changing settings while working defers the restart');
    await rt.onTurnEnd('manager', { lastMessage: null, reason: 'test' });
    rt.agents.manager.state = 'idle';
    return rt;
  };
  const settle = async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  };
  const restartAttempts = (id: string) => db.events.list(id).filter((e) => /unknown adapter|not installed/.test(e.text)).length;

  try {
    const control = await setup('restart-control');
    const beforeControl = restartAttempts(control.project.id);
    mock.timers.tick(1600);
    await settle();
    assert.ok(restartAttempts(control.project.id) > beforeControl, 'control: an unpaused project restarts after the deferred timer');

    const target = await setup('restart-paused');
    await target.hold(false, { reason: 'user' });
    assert.equal(target.project.hold?.state, 'paused', 'setup: the target is paused before the deferred timer fires');
    const beforeTarget = restartAttempts(target.project.id);
    mock.timers.tick(1600);
    await settle();
    assert.equal(restartAttempts(target.project.id), beforeTarget, 'a paused project must not restart behind the user');
    assert.equal(target.pendingRestart.manager, true, 'the deferred restart stays pending while paused');

    await target.unhold('user');
    await settle();
    assert.ok(restartAttempts(target.project.id) > beforeTarget, 'resume applies the deferred settings restart');
  } finally {
    for (const id of ids) await disposeRuntime(id);
    mock.timers.reset();
  }
});

test('a settings change while paused waits for resume', async () => {
  const ids: string[] = [];
  const pausedSettings = (instructions = '') => ({
    ...settings(),
    agents: {
      manager: { adapter: 'missing-adapter-proof', model: null, effort: null, permission: 'auto' },
      developer: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
      auditor: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
    },
    instructions: { manager: instructions, developer: '', auditor: '' },
  });
  const fakeAgent = (stops: number[]) => ({
    state: 'idle',
    canSteer: true,
    approvals: new Map(),
    pid: () => 999999,
    send: async () => {},
    stop: async () => void stops.push(1),
    status: () => ({}),
  });
  const setup = async (name: string) => {
    const path = join(home, name);
    mkdirSync(path, { recursive: true });
    const p = db.projects.create(name, path, pausedSettings());
    ids.push(p.id);
    const rt = runtime(p.id) as any;
    rt.broadcastStatus = () => {};
    rt.broadcastRuntime = () => {};
    rt.scheduleDrive = () => {};
    const stops: number[] = [];
    rt.agents.manager = fakeAgent(stops);
    return { rt, stops };
  };

  try {
    const control = await setup('settings-control');
    await assert.rejects(
      control.rt.updateSettings(pausedSettings('changed while unpaused')),
      /not installed|unknown adapter/i,
      'control: an unpaused settings change restarts the idle agent immediately',
    );
    assert.equal(control.stops.length, 1, 'control: the restart stops the old agent');

    const target = await setup('settings-paused');
    await target.rt.hold(false, { reason: 'user' });
    assert.equal(target.rt.project.hold?.state, 'paused', 'setup: the target is paused');
    await target.rt.updateSettings(pausedSettings('changed while paused'));
    assert.equal(target.stops.length, 0, 'a paused project must not stop or restart an agent behind the user');
    assert.equal(target.rt.pendingRestart.manager, true, 'the settings restart must be deferred to resume');

    await target.rt.unhold('user');
    assert.equal(target.stops.length, 1, 'resume applies the deferred settings restart');
  } finally {
    for (const id of ids) await disposeRuntime(id);
  }
});

test('a user message to a disabled auditor is refused', async () => {
  const ids: string[] = [];
  try {
    const p = db.projects.create('user-message-auditor', join(home, 'user-message-auditor'), settings());
    ids.push(p.id);
    const rt = runtime(p.id);

    await rt.userMessage('manager', 'control message');
    assert.ok(db.messages.pending(p.id, 'manager').some((m) => m.text === 'control message'), 'control: a message to an enabled role is queued');

    await assert.rejects(rt.userMessage('auditor', 'hidden message'), /no auditor/, 'a disabled auditor must refuse a user message');
    assert.equal(db.messages.pending(p.id, 'auditor').length, 0, 'no message may be queued for a disabled auditor');
  } finally {
    for (const id of ids) await disposeRuntime(id);
  }
});

test('a backup return deferred at turn end waits through a pause and runs on resume', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const ids: string[] = [];
  const deferredReturnSettings = () => ({
    ...settings(),
    agents: {
      manager: { adapter: 'missing-adapter-proof', model: null, effort: null, permission: 'auto' },
      developer: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
      auditor: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
    },
  });
  const fakeAgent = () => ({
    state: 'idle',
    canSteer: true,
    approvals: new Map(),
    pid: () => 999999,
    send: async () => {},
    stop: async () => {},
    status: () => ({}),
  });
  const setup = async (name: string) => {
    const p = db.projects.create(name, join(home, name), deferredReturnSettings());
    ids.push(p.id);
    const rt = runtime(p.id) as any;
    rt.broadcastStatus = () => {};
    rt.broadcastRuntime = () => {};
    rt.pump = async () => {};
    rt.scheduleDrive = () => {};
    rt.scheduleHeartbeat = () => {};
    rt.agents.manager = fakeAgent();
    rt.linkIdx.manager = 1;
    rt.returnAfterTurn.manager = true;
    await rt.onTurnEnd('manager', { lastMessage: null, reason: 'test' });
    rt.agents.manager.state = 'idle';
    return rt;
  };
  const settle = async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  };

  try {
    const control = await setup('return-control');
    mock.timers.tick(1600);
    await settle();
    assert.equal(control.linkIdx.manager, 0, 'control: an unpaused backup returns after the deferred timer');

    const target = await setup('return-paused');
    await target.hold(false, { reason: 'user' });
    assert.equal(target.project.hold?.state, 'paused', 'setup: the target is paused before the timer fires');
    mock.timers.tick(1600);
    await settle();
    assert.equal(target.linkIdx.manager, 1, 'a paused project must stay on the backup while held');

    await target.unhold('user');
    await settle();
    assert.equal(target.linkIdx.manager, 0, 'resume applies the backup return deferred at a held turn end');
  } finally {
    for (const id of ids) await disposeRuntime(id);
    mock.timers.reset();
  }
});

test('a user message steered into a working manager suppresses the stall alert', async () => {
  const ids: string[] = [];
  const fakeAgent = (state: string) => ({ state, canSteer: true, send: async () => {}, stop: async () => {} });
  const make = async (name: string, state: string) => {
    const p = db.projects.create(name, join(home, name), { ...settings(), autopilot: true });
    ids.push(p.id);
    db.tasks.create(p.id, { title: 'P01 — open work', status: 'todo' }, 'user');
    const rt = runtime(p.id) as any;
    rt.agents.manager = fakeAgent(state);
    rt.broadcastStatus = () => {};
    rt.broadcastRuntime = () => {};
    rt.scheduleDrive = () => {};
    return rt;
  };
  const settle = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };

  try {
    const control = await make('steer-idle-control', 'idle');
    await control.userMessage('manager', 'please continue');
    await settle();
    assert.equal(db.messages.pending(control.project.id, 'manager').length, 0, 'control: user message delivered');
    await control.onTurnEnd('manager', { lastMessage: 'ok', reason: 'test' });
    assert.equal(db.attention.open(control.project.id).length, 0, 'control: idle user turn must not raise a stall alert');

    const target = await make('steer-working-target', 'working');
    await target.userMessage('manager', 'please continue while working');
    await settle();
    assert.equal(db.messages.pending(target.project.id, 'manager').length, 0, 'target: steered message delivered');
    await target.onTurnEnd('manager', { lastMessage: 'ok', reason: 'test' });
    assert.equal(db.attention.open(target.project.id).length, 0, 'a user-steered turn must not raise a stall alert');
  } finally {
    for (const id of ids) await disposeRuntime(id);
  }
});

test('a usage limit during a memory pause takes over the hold until its reset', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const ids: string[] = [];
  try {
    const make = (name: string) => {
      const p = db.projects.create(name, join(home, name), settings());
      ids.push(p.id);
      return runtime(p.id);
    };
    const limit = { provider: 'claude' as const, text: 'usage limit hit', resetsAt: Date.now() + 60_000 };
    const expectedResume = limit.resetsAt + 90_000;

    const control = make('limit-control');
    control.onLimit('manager', limit);
    assert.equal(control.project.hold?.reason, 'limit', 'control: first limit pause is recorded');
    assert.equal(control.project.hold?.resumeAt, expectedResume, 'control: reset time includes grace');

    const user = make('user-pause-control');
    await user.hold(false, { reason: 'user' });
    user.onLimit('manager', limit);
    assert.equal(user.project.hold?.reason, 'user', 'control: a user pause still wins');

    const target = make('memory-pause-target');
    await target.hold(false, { reason: 'memory' });
    target.onLimit('manager', limit);
    assert.equal(target.project.hold?.reason, 'limit', 'a usage limit must replace an automatic memory pause');
    assert.ok(target.project.hold?.resumeAt && target.project.hold.resumeAt >= expectedResume, 'usage-limit resume time must be kept');
  } finally {
    mock.timers.reset();
    for (const id of ids) await disposeRuntime(id);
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

test("the manager's questions form a list; SelfDrive's own alerts replace only each other", async () => {
  const ids: string[] = [];
  const action = { type: 'fuse' as const, wakes: 3, max: 3 };
  const make = (name: string) => {
    const p = db.projects.create(name, join(home, name), settings());
    ids.push(p.id);
    return runtime(p.id);
  };
  const reasons = (id: string) => db.attention.open(id).map((a) => a.reason).sort();
  try {
    const rt = make('ask-list');
    rt.requestUser('manager', 'q1', 'need 1', []);
    rt.requestUser('manager', 'q2', 'need 2', []);
    assert.deepEqual(reasons(rt.project.id), ['q1', 'q2'], 'a second question must not dismiss the first');

    rt.requestUser('manager', 'stall 1', 'need', [], true);
    rt.requestUser('manager', 'stall 2', 'need', [], true);
    assert.deepEqual(reasons(rt.project.id), ['q1', 'q2', 'stall 2'], 'a newer SelfDrive alert replaces the older one only');

    rt.requestUser('manager', 'fuse', 'need', [], false, action);
    assert.deepEqual(reasons(rt.project.id), ['fuse', 'q1', 'q2'], 'an action alert replaces the stale SelfDrive alert, never a question');
    rt.requestUser('manager', 'stall 3', 'need', [], true);
    assert.ok(reasons(rt.project.id).includes('fuse'), 'an open action alert stays until the user decides');

    for (let i = 3; i <= 10; i++) rt.requestUser('manager', `q${i}`, 'need', []);
    assert.throws(() => rt.requestUser('manager', 'q11', 'need', []), /already has 10 open questions/);
    assert.throws(() => rt.requestUser('manager', 'q11', 'need', []), /withdraw_user_request/);

    const q1 = db.attention.open(rt.project.id).find((a) => a.reason === 'q1')!;
    const fuse = db.attention.open(rt.project.id).find((a) => a.reason === 'fuse')!;
    rt.withdrawUserRequest(q1.id, 'decided meanwhile');
    assert.ok(!reasons(rt.project.id).includes('q1'), 'a withdrawn question leaves the list');
    assert.throws(() => rt.withdrawUserRequest(fuse.id, 'x'), /no open question/, 'SelfDrive alerts cannot be withdrawn by the manager');
    rt.requestUser('manager', 'q11', 'need', []);
    assert.ok(reasons(rt.project.id).includes('q11'), 'withdrawing frees a place on the list');
  } finally {
    for (const id of ids) await disposeRuntime(id);
  }
});

test('a foreign task id in a report cannot enter this project verification', async () => {
  const ids: string[] = [];
  const make = (name: string) => {
    const p = db.projects.create(name, join(home, name), settings());
    ids.push(p.id);
    return p;
  };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn: () => boolean) => {
    for (let i = 0; i < 25; i++) {
      if (fn()) return true;
      await wait(20);
    }
    return false;
  };
  try {
    const own = make('report-foreign-own');
    const other = make('report-foreign-other');
    const ownTask = db.tasks.create(own.id, { title: 'P01 — own work', status: 'review' }, 'user');
    const foreignTask = db.tasks.create(other.id, { title: 'P01 — other work', status: 'review' }, 'user');
    const rt = runtime(own.id) as any;
    rt.broadcastStatus = () => {};
    rt.broadcastRuntime = () => {};
    rt.pump = async () => {};
    rt.scheduleDrive = () => {};

    rt.report(ownTask.id, 'done', 'own report');
    assert.equal(await waitFor(() => db.evidence.forTask(own.id, ownTask.id).length > 0), true, 'control: own report still verifies');
    assert.ok(db.messages.list(own.id, 100).some((m) => m.taskId === ownTask.id), 'control: own task id still reaches the manager');

    rt.report(foreignTask.id, 'done', 'foreign report');
    await waitFor(() => db.evidence.forTask(own.id, foreignTask.id).length > 0);
    assert.deepEqual(db.evidence.forTask(own.id, foreignTask.id), [], 'a foreign task must not create verification evidence here');
    assert.equal(
      db.messages.list(own.id, 100).some((m) => m.taskId === foreignTask.id),
      false,
      'a foreign task id must not be delivered to this project manager',
    );
  } finally {
    for (const id of ids) await disposeRuntime(id);
  }
});

test('a subagent id cannot escape the Claude transcript directory', async () => {
  const claudeHome = mkdtempSync(join(tmpdir(), 'sd-transcript-home-'));
  const realHome = process.env.HOME;
  process.env.HOME = claudeHome;
  const ids: string[] = [];
  try {
    const sessionDir = join(claudeHome, '.claude', 'projects', 'proj', 'sess', 'subagents');
    mkdirSync(sessionDir, { recursive: true });
    const line = (text: string) => JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { content: text } }) + '\n';
    writeFileSync(join(sessionDir, 'agent-safe.jsonl'), line('SAFE LOCAL TRANSCRIPT'));
    writeFileSync(join(claudeHome, 'outside.jsonl'), line('OUTSIDE SECRET'));

    const p = db.projects.create('transcript traversal', join(home, 'transcript-traversal'), settings());
    ids.push(p.id);
    const rt = runtime(p.id) as any;
    rt.broadcastStatus = () => {};
    rt.onSubagent('developer', { kind: 'start', agentId: 'safe', agentType: 'test', prompt: 'control' });
    const safe = await rt.subagentTranscript('developer-safe');
    assert.ok(safe.some((i) => i.text === 'SAFE LOCAL TRANSCRIPT'), 'control: a normal id reads its own transcript');

    const escapeId = 'x/../../../../../../outside';
    rt.onSubagent('developer', { kind: 'start', agentId: escapeId, agentType: 'test', prompt: 'target' });
    const target = await rt.subagentTranscript(`developer-${escapeId}`);
    assert.equal(target.some((i) => i.text === 'OUTSIDE SECRET'), false, 'a subagent id must not read a JSONL file outside Claude projects');
  } finally {
    if (realHome === undefined) delete process.env.HOME;
    else process.env.HOME = realHome;
    for (const id of ids) await disposeRuntime(id);
    rmSync(claudeHome, { recursive: true, force: true });
  }
});

test('planning mode refuses a dispatch without a task id', async () => {
  const ids: string[] = [];
  const make = (name: string, planning: boolean) => {
    const p = db.projects.create(name, join(home, name), settings());
    if (planning)
      db.projects.setPlanning(p.id, {
        stage: 'planning',
        brief: { goal: 'demo', users: '', features: '', constraints: '', existingCode: false },
        stackOptions: [],
        stack: null,
        round: 1,
        plan: null,
        feedback: [],
        startedAt: Date.now(),
      } as any);
    const rt = runtime(p.id) as any;
    rt.broadcastStatus = () => {};
    rt.broadcastRuntime = () => {};
    rt.pump = async () => {};
    rt.scheduleDrive = () => {};
    rt.scheduleHeartbeat = () => {};
    ids.push(p.id);
    return { p, rt };
  };
  try {
    const control = make('dispatch-control', false);
    String(control.rt.dispatch('normal work', null, 'manager'));
    assert.ok(db.messages.list(control.p.id, 50).some((m) => m.text.includes('normal work')), 'control: dispatch works outside planning');

    const target = make('dispatch-planning', true);
    assert.throws(
      () => target.rt.dispatch('work dispatched during planning', null, 'manager'),
      /Planning mode|plan_ready/i,
      'planning mode must refuse a task-less dispatch',
    );
    assert.equal(
      db.messages.list(target.p.id, 50).some((m) => m.text.includes('work dispatched during planning')),
      false,
      'planning dispatch must not reach the developer',
    );
  } finally {
    for (const id of ids) await disposeRuntime(id);
  }
});

test('settings changes restart the running fallback but not unused backups', async () => {
  const ids: string[] = [];
  const clone = (x: any) => JSON.parse(JSON.stringify(x));
  const withFallback = () => {
    const s: any = settings();
    s.agents.manager.fallbacks = [{ adapter: 'codex', model: 'backup-1', effort: null, permission: 'auto' }];
    return s;
  };
  try {
    const p = db.projects.create('fallback restart', join(home, 'fallback-restart'), withFallback());
    ids.push(p.id);
    const rt = runtime(p.id) as any;
    const restarts: string[] = [];
    rt.broadcastStatus = () => {};
    rt.broadcastRuntime = () => {};
    rt.pump = async () => {};
    rt.scheduleDrive = () => {};
    rt.scheduleHeartbeat = () => {};
    rt.agents.manager = { state: 'idle', stop: async () => {} };
    rt.restartAgent = async (role: string) => { restarts.push(role); };

    const unusedBackup = clone(rt.settings);
    unusedBackup.agents.manager.fallbacks[0].model = 'backup-2';
    await rt.updateSettings(unusedBackup);
    assert.deepEqual(restarts, [], 'control: editing an unused backup must not restart the agent');

    restarts.length = 0;
    const primary = clone(rt.settings);
    primary.agents.manager.model = 'primary-2';
    await rt.updateSettings(primary);
    assert.deepEqual(restarts, ['manager'], 'control: changing the running primary restarts the agent');

    restarts.length = 0;
    rt.linkIdx.manager = 1;
    const activeBackup = clone(rt.settings);
    activeBackup.agents.manager.fallbacks[0].model = 'backup-3';
    await rt.updateSettings(activeBackup);
    assert.deepEqual(restarts, ['manager'], 'changing the running fallback must restart the agent');
  } finally {
    for (const id of ids) await disposeRuntime(id);
  }
});

test('deleting an unused earlier fallback keeps the active fallback selected', async () => {
  const ids: string[] = [];
  const clone = (x: any) => JSON.parse(JSON.stringify(x));
  const withFallbacks = () => {
    const s: any = settings();
    s.agents.manager.fallbacks = [
      { adapter: 'codex', model: 'unused', effort: null, permission: 'auto' },
      { adapter: 'codex', model: 'active', effort: null, permission: 'auto' },
    ];
    return s;
  };
  const make = async (name: string) => {
    const p = db.projects.create(name, join(home, name), withFallbacks());
    ids.push(p.id);
    const rt = runtime(p.id) as any;
    rt.broadcastStatus = () => {};
    rt.broadcastRuntime = () => {};
    rt.pump = async () => {};
    rt.scheduleDrive = () => {};
    rt.scheduleHeartbeat = () => {};
    rt.agents.manager = { state: 'idle', stop: async () => {} };
    rt.restartAgent = async () => {};
    rt.linkIdx.manager = 2;
    return rt;
  };

  try {
    const control = await make('fallback-index-control');
    await control.updateSettings(clone(control.settings));
    assert.equal(control.linkIdx.manager, 2, 'control: an unchanged chain keeps the active fallback');

    const target = await make('fallback-index-delete');
    const next = clone(target.settings);
    next.agents.manager.fallbacks = [next.agents.manager.fallbacks[1]];
    await target.updateSettings(next);
    assert.equal(target.linkIdx.manager, 1, 'deleting an unused earlier fallback must keep the active fallback selected');
  } finally {
    for (const id of ids) await disposeRuntime(id);
  }
});

test('shared branch notifications show the sd/ prefix once', async () => {
  const p = db.projects.create('branch label', join(home, 'branch-label'), settings());
  try {
    const rt = runtime(p.id) as any;
    rt.broadcastStatus = () => {};
    rt.broadcastRuntime = () => {};
    rt.pump = async () => {};
    const event = (branch: string, subject: string) => [
      { type: 'commits' as const, branch, s: { sha: 'aaaaaaaabbbbcccc', at: Date.now(), subject, merged: false }, count: 1 },
    ];

    rt.onBranchEvents(event('laptop/control', 'control subject'));
    const control = db.messages.list(p.id, 100).find((m) => m.text.includes('control subject'));
    assert.ok(control, 'control: branch notification must exist');
    assert.match(control.text, /sd\/laptop\/control/, 'a bare branch gets the sd/ prefix');
    assert.ok(!control.text.includes('sd/sd/'), 'control: no doubled prefix');

    rt.onBranchEvents(event('sd/laptop/topic', 'target subject'));
    const target = db.messages.list(p.id, 100).find((m) => m.text.includes('target subject'));
    assert.ok(target, 'target: branch notification must exist');
    assert.match(target.text, /sd\/laptop\/topic: 1 new commit/, 'scanned branch is still shown with sd/');
    assert.ok(!target.text.includes('sd/sd/'), 'a scanned sd/ branch must not be prefixed twice');
  } finally {
    await disposeRuntime(p.id);
  }
});

test('a restart-pending turn still delivers queued wake-ups after restarting', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const ids: string[] = [];
  const settle = async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
    await new Promise((r) => setImmediate(r));
  };
  const scenario = async (pendingRestart: boolean) => {
    const p = db.projects.create(pendingRestart ? 'restart target' : 'restart control', join(home, pendingRestart ? 'restart-target' : 'restart-control'), { ...settings(), autopilot: true, maxAutoWakes: 0 });
    ids.push(p.id);
    const rt = runtime(p.id) as any;
    rt.broadcastStatus = () => {};
    rt.broadcastRuntime = () => {};
    rt.scheduleDrive = () => {};
    rt.scheduleHeartbeat = () => {};
    const delivered: string[] = [];
    const restarts: string[] = [];
    rt.agents.manager = {
      state: 'working',
      canSteer: false,
      approvals: new Map(),
      send: async (text: string) => delivered.push(text),
      stop: async () => {},
    };
    rt.restartAgent = async (role: string) => {
      restarts.push(role);
      rt.pendingRestart[role] = false;
      rt.agents.manager.state = 'idle';
    };
    rt.post({ sender: 'system', recipient: 'manager', kind: 'system', text: 'queued wake-up', wake: true, steer: false });
    await settle();
    assert.equal(delivered.length, 0, 'setup: message stays queued while the manager works');
    assert.equal(db.messages.pending(p.id, 'manager').length, 1, 'setup: one message is pending');
    rt.agents.manager.state = 'idle';
    rt.pendingRestart.manager = pendingRestart;
    rt.onTurnEnd('manager', { lastMessage: 'done', reason: 'test' });
    await settle();
    if (pendingRestart) {
      assert.deepEqual(restarts, [], 'setup: restart is deferred');
      mock.timers.tick(1600);
      await settle();
      assert.deepEqual(restarts, ['manager'], 'setup: deferred restart ran');
    }
    return { delivered, pending: db.messages.pending(p.id, 'manager') };
  };

  try {
    const control = await scenario(false);
    assert.equal(control.delivered.length, 1, 'control: a normal turn end delivers the queued wake-up');
    assert.equal(control.pending.length, 0, 'control: no message remains pending');

    const target = await scenario(true);
    assert.equal(target.delivered.length, 1, 'a restart-pending turn must deliver the queued wake-up after restarting');
    assert.equal(target.pending.length, 0, 'no message may remain pending after the restart');
  } finally {
    mock.timers.reset();
    for (const id of ids) await disposeRuntime(id);
  }
});

test('closed-thread branch events do not wake the manager', async () => {
  const mail = await import('../../server/mail.ts');
  const p = db.projects.create('mail-wake-rule', join(home, 'mail-wake-rule'), settings());
  const rt = runtime(p.id) as any;
  rt.broadcastStatus = () => {};
  rt.broadcastRuntime = () => {};
  rt.pump = async () => {};
  mail.onDeliver((projectId, t, it) => runtime(projectId).deliverMail(t, it));

  const thread = (id: string, status: 'open' | 'closed') => ({
    id,
    projectId: p.id,
    peerId: 'peer',
    subject: 'Branch',
    status,
    waitingOn: null,
    openedNode: 'peer',
    openedName: 'Peer',
    openedRole: 'user' as const,
    branch: `sd/laptop/${id}`,
    createdAt: 100,
    updatedAt: 100,
    closedAt: status === 'closed' ? 150 : null,
    closedBy: status === 'closed' ? 'Peer · user' : null,
  });
  const item = (id: string, threadId: string, kind: string, ts: number, toRole: 'manager' | null = 'manager') => ({
    id,
    threadId,
    fromNode: 'peer',
    fromName: 'Peer',
    fromRole: 'system' as const,
    toRole,
    kind,
    text: `${kind}-text`,
    ts,
  });
  const wakeFor = (id: string) =>
    db.messages.pending(p.id, 'manager').filter((m) => m.text.includes(`thread ${id.slice(0, 8)}`)).map((m) => m.wake);

  try {
    mail.receive(p.id, 'peer', thread('open-thread', 'open'), [item('open-event', 'open-thread', 'event', 200)]);
    assert.deepEqual(wakeFor('open-thread'), [false], 'control: an event in an open thread must not wake');

    mail.receive(p.id, 'peer', thread('closed-message', 'closed'), [
      item('closed-message-reopen', 'closed-message', 'reopen', 249, null),
      item('closed-message-item', 'closed-message', 'message', 250),
    ]);
    assert.deepEqual(wakeFor('closed-message'), [true], 'control: a real message in a closed thread still reopens and wakes');

    mail.receive(p.id, 'peer', thread('closed-thread', 'closed'), [item('closed-event', 'closed-thread', 'event', 300)]);
    assert.deepEqual(wakeFor('closed-thread'), [false], 'a closed-thread branch event must stay in the archive without waking');
  } finally {
    mail.onDeliver(null);
    await disposeRuntime(p.id);
  }
});

test('disabling the auditor clears an in-flight audit', async () => {
  const scenario = async (name: string, nextAuditor: boolean) => {
    const p = db.projects.create(name, join(home, name), { ...settings(), auditor: true });
    const rt = runtime(p.id) as any;
    rt.broadcastStatus = () => {};
    const task = db.tasks.create(p.id, { title: 'P01 — audit in flight', status: 'review' }, 'user');
    try {
      rt.setVerifying(task.id, 'denetçi inceliyor', true);
      await rt.updateSettings({ ...settings(), auditor: nextAuditor });
      return rt.verifyingList();
    } finally {
      await disposeRuntime(p.id);
    }
  };

  const control = await scenario('auditor-unchanged', true);
  assert.equal(control.length, 1, 'control: an unchanged auditor keeps the in-flight audit state');

  const target = await scenario('auditor-disabled', false);
  assert.equal(target.length, 0, 'disabling the auditor must clear the in-flight audit state');
});

test('failed checks reopen a task that was overridden to done', () => {
  const scenario = async (name: string, ok: boolean) => {
    const p = db.projects.create(name, join(home, name), settings());
    const rt = runtime(p.id) as any;
    rt.broadcastStatus = () => {};
    const task = db.tasks.create(p.id, { title: 'P01 — override', status: 'review' }, 'user');
    try {
      rt.userOverrideDone(task.id);
      rt.setTaskStatus(db.tasks.get(task.id), 'done', 'user');
      db.evidence.add(p.id, { taskId: task.id, kind: 'observation', by: 'system', data: { files: [], flags: [] } });
      db.evidence.add(p.id, { taskId: task.id, kind: 'checks', by: 'system', data: [{ cmd: 'test', ok }] });
      rt.verifyTask('manager', task.id, 'pass', 'report', []);
      return db.tasks.get(task.id)?.status;
    } finally {
      await disposeRuntime(p.id);
    }
  };

  return (async () => {
    const control = await scenario('override-passing-checks', true);
    assert.equal(control, 'done', 'control: passing checks leave an overridden task done');
    const target = await scenario('override-failing-checks', false);
    assert.equal(target, 'in_progress', 'failed checks must reopen an overridden task even after a passing verdict');
  })();
});

test('a pause treats an agent waiting for an approval as mid-turn', async () => {
  const rt = runtime(db.projects.create('pause-waiting', '/tmp/pause-waiting', settings()).id);
  rt.broadcastStatus = () => {};
  rt.broadcastRuntime = () => {};
  rt.agents.developer = {
    state: 'waiting',
    canSteer: false,
    approvals: new Map(),
    send: async () => {},
    stop: async () => {},
    interrupt: async () => {},
  } as any;

  await rt.hold(false);
  assert.equal(rt.project.hold?.state, 'pausing', 'an agent waiting for an approval is mid-turn, not at a safe point');

  // Control: with no agent mid-turn the pause takes effect at once.
  const idle = runtime(db.projects.create('pause-idle', '/tmp/pause-idle', settings()).id);
  idle.broadcastStatus = () => {};
  idle.broadcastRuntime = () => {};
  await idle.hold(false);
  assert.equal(idle.project.hold?.state, 'paused', 'control: a project with no running agent pauses at once');
});

test('a forced pause cuts the turn of an agent waiting for an approval', async () => {
  const rt = runtime(db.projects.create('stop-waiting', '/tmp/stop-waiting', settings()).id);
  rt.broadcastStatus = () => {};
  rt.broadcastRuntime = () => {};
  let cut = 0;
  rt.agents.developer = {
    state: 'waiting',
    canSteer: false,
    approvals: new Map(),
    send: async () => {},
    stop: async () => {},
    interrupt: async () => void cut++,
  } as any;

  await rt.hold(true);
  assert.equal(cut, 1, '"Stop now" must cut a turn blocked on an approval');
});

test('stopping an agent cancels its scheduled retry wake-up', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const ids: string[] = [];
  const failure = { kind: 'transient' as const, code: 'proof', text: 'temporary provider error', resetsAt: null };
  const resumeCount = (projectId: string) =>
    db.messages.list(projectId, 50).filter((m) => m.kind === 'resume' && m.sender === 'system').length;
  const make = (name: string) => {
    const p = db.projects.create(name, join(home, name), settings());
    ids.push(p.id);
    const rt = runtime(p.id) as any;
    rt.broadcastStatus = () => {};
    rt.broadcastRuntime = () => {};
    rt.agents.developer = { state: 'idle', canSteer: false, approvals: new Map(), send: async () => {}, stop: async () => {} };
    return { p, rt };
  };
  const settle = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };

  try {
    const control = make('retry-control');
    control.rt.host('developer').onFailure(failure);
    mock.timers.tick(30_001);
    await settle();
    assert.equal(resumeCount(control.p.id), 1, 'control: an unstopped agent still gets its retry wake-up');

    const target = make('retry-target');
    target.rt.host('developer').onFailure(failure);
    await target.rt.stopAgent('developer');
    mock.timers.tick(30_001);
    await settle();
    assert.equal(resumeCount(target.p.id), 0, 'a stopped agent must not be woken by a retry timer left running');
  } finally {
    for (const id of ids) await disposeRuntime(id);
    mock.timers.reset();
  }
});

test('stopping the auditor releases its in-flight audit', async () => {
  const scenario = async (name: string, stopRole: 'auditor' | 'developer') => {
    const p = db.projects.create(name, join(home, name), { ...settings(), auditor: true });
    const rt = runtime(p.id) as any;
    rt.broadcastStatus = () => {};
    rt.broadcastRuntime = () => {};
    const task = db.tasks.create(p.id, { title: 'P01 — audit in flight', status: 'review' }, 'user');
    const fake = { state: 'idle', canSteer: false, approvals: new Map(), send: async () => {}, stop: async () => {} };
    rt.agents.auditor = { ...fake };
    rt.agents.developer = { ...fake };
    try {
      rt.setVerifying(task.id, 'denetçi inceliyor', true);
      await rt.stopAgent(stopRole);
      return rt.verifyingList();
    } finally {
      await disposeRuntime(p.id);
    }
  };

  // the control proves the release is scoped to the role that owned the audit
  const control = await scenario('stop-developer', 'developer');
  assert.equal(control.length, 1, 'control: stopping another role keeps the auditor-backed audit');

  const target = await scenario('stop-auditor', 'auditor');
  assert.equal(target.length, 0, 'stopping the auditor must release the audit; verifying.size else blocks drive() forever');
});

test('a rejected delivery stays pending and is retried, not reported as delivered', async () => {
  const ids: string[] = [];
  const make = async (name: string, send: () => Promise<void>) => {
    const p = db.projects.create(name, join(home, name), settings());
    ids.push(p.id);
    const rt = runtime(p.id) as any;
    rt.agents.developer = { state: 'idle', canSteer: true, send, stop: async () => {} };
    rt.broadcastStatus = () => {};
    rt.broadcastRuntime = () => {};
    return rt;
  };
  const queued = (projectId: string) =>
    db.messages.add(projectId, { sender: 'user', recipient: 'developer', kind: 'user', text: 'carry on', wake: true });

  try {
    const control = await make('delivery-control', async () => {});
    const ok = queued(control.project.id);
    await control.pump('developer');
    assert.equal(db.messages.get(ok.id)!.status, 'delivered', 'control: an accepted send is delivered');

    const target = await make('delivery-rejected', async () => {
      throw new Error('turn/start failed: usageLimitExceeded');
    });
    const msg = queued(target.project.id);
    await target.pump('developer');
    assert.equal(db.messages.get(msg.id)!.status, 'pending', 'a transport that rejected the text must not report it delivered');

    // The transport recovers (or the next pump finds a working agent): the retained message goes out.
    target.agents.developer.send = async () => {};
    await target.pump('developer');
    assert.equal(db.messages.get(msg.id)!.status, 'delivered', 'a message kept pending by a failed send is retried');
  } finally {
    for (const id of ids) await disposeRuntime(id);
  }
});

test('a Start after the agent process died replaces it instead of returning the dead object', async () => {
  const dir = join(home, 'dead-start');
  mkdirSync(dir, { recursive: true });
  // A controlled, absent CLI: startAgent must still try to open a process (and fail loudly) rather
  // than hand back the object whose process is already gone.
  writeFileSync(join(process.env.SELFDRIVE_HOME!, 'adapters.json'), JSON.stringify([{ id: 'proof-missing', terminal: { command: '/nonexistent/selfdrive-proof-agent' } }]));
  const p = db.projects.create('dead-start', dir, {
    ...settings(),
    agents: { ...settings().agents, developer: { adapter: 'proof-missing', model: null, effort: null, permission: 'auto' } },
  });
  const rt = runtime(p.id) as any;
  let stopped = false;
  const dead = { state: 'error', canSteer: true, pid: () => null, send: async () => {}, stop: async () => { stopped = true; } };
  try {
    // Control: an agent whose process is alive is still reused, not replaced.
    const live = { state: 'idle', canSteer: true, pid: () => 123, send: async () => {}, stop: async () => {} };
    rt.agents.manager = live;
    assert.equal(await rt.startAgent('manager'), live, 'control: a live agent is reused');

    rt.agents.developer = dead;
    await assert.rejects(rt.startAgent('developer'), /not installed|unknown adapter/i, 'Start must attempt a fresh start, not return the dead agent');
    assert.equal(rt.agents.developer, undefined, 'the dead agent entry is removed');
    assert.equal(stopped, true, 'the dead object is closed');
  } finally {
    await disposeRuntime(p.id);
  }
});

test('a subagent left running by a dead agent process does not pin the next Stop turn', async () => {
  const { PtyAgent } = await import('../../server/agents/pty.ts');
  const subagent = (projectId: string, id: string) => ({
    id,
    projectId,
    role: 'developer' as const,
    agentType: 'Explore',
    description: 'died with its CLI',
    prompt: 'look around',
    status: 'running' as const,
    startedAt: Date.now(),
    endedAt: null,
    lastMessage: null,
    toolCalls: 1,
    lastTool: 'bash',
    transcriptPath: null,
    threadId: null,
  });
  const stopOnRestart = async (rt: any) => {
    rt.agents.developer = { state: 'idle', canSteer: false, pid: () => null, send: async () => {}, stop: async () => {} };
    await rt.stopAgent('developer');
    const host = rt.host('developer');
    const agent = new PtyAgent(host, { adapter: 'codex', model: null, effort: null, permission: 'auto' }, { cmd: '/bin/true', args: [], completion: 'claude-hooks' });
    rt.agents.developer = agent;
    agent.handleHook('Stop', { session_id: 'test-session', background_tasks: [] });
    return agent;
  };

  const control = db.projects.create('stale-subagent-control', join(home, 'stale-subagent-control'), settings());
  const target = db.projects.create('stale-subagent-target', join(home, 'stale-subagent-target'), settings());
  const startOnly = db.projects.create('stale-subagent-start', join(home, 'stale-subagent-start'), {
    ...settings(),
    agents: { ...settings().agents, developer: { adapter: 'proof-missing', model: null, effort: null, permission: 'auto' } },
  });
  db.subagents.upsert(subagent(target.id, 'developer-dead-sub'));
  db.subagents.upsert(subagent(startOnly.id, 'developer-crashed-sub'));
  writeFileSync(join(process.env.SELFDRIVE_HOME!, 'adapters.json'), JSON.stringify([{ id: 'proof-missing', terminal: { command: '/nonexistent/selfdrive-proof-agent' } }]));
  try {
    const controlAgent = await stopOnRestart(runtime(control.id) as any);
    assert.equal(controlAgent.state, 'idle', 'control: Stop ends a turn with no subagents');

    const agent = await stopOnRestart(runtime(target.id) as any);
    assert.notEqual(db.subagents.get('developer-dead-sub')!.status, 'running', 'a stopped agent\'s subagent is closed');
    assert.equal(agent.state, 'idle', 'the closed subagent no longer pins the restarted agent\'s Stop turn');

    // A crashed CLI that is being started again: the new process cannot own the old subagent either.
    const restarted = runtime(startOnly.id) as any;
    await assert.rejects(restarted.startAgent('developer'), /not installed|unknown adapter/i, 'setup: the controlled CLI is absent');
    assert.notEqual(db.subagents.get('developer-crashed-sub')!.status, 'running', 'a fresh start closes subagents left by the crashed process');
  } finally {
    for (const p of [control, target, startOnly]) await disposeRuntime(p.id);
  }
});

test('a wake-less note to an idle developer does not block the drive or the stall alert', async () => {
  const setup = (name: string, fullAuto: boolean, wake: boolean | null) => {
    const p = db.projects.create(name, join(home, name), { ...settings(), autopilot: true, fullAuto, heartbeatMin: 0 });
    db.tasks.create(p.id, { title: 'P01 — open work', status: 'todo' }, 'user');
    const rt = runtime(p.id) as any;
    const sent: string[] = [];
    const agent = () => ({
      state: 'idle',
      canSteer: false,
      approvals: new Map(),
      pid: () => null,
      send: async (text: string) => sent.push(text),
      stop: async () => {},
      status: () => ({}),
    });
    rt.agents.manager = agent();
    rt.agents.developer = agent();
    if (wake !== null)
      db.messages.add(p.id, { sender: 'manager', recipient: 'developer', kind: wake ? 'task' : 'note', text: wake ? 'do the work' : 'FYI, no action', wake });
    return { rt, id: p.id, sent };
  };
  const settle = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  const ids: string[] = [];
  try {
    const drive = setup('note-drive', true, false);
    ids.push(drive.id);
    assert.equal(db.messages.pending(drive.id, 'developer').length, 1, 'setup: the note is pending and does not start a turn');
    drive.rt.drive();
    await settle();
    assert.ok(drive.sent.length > 0, 'a wake-less note must not block the full-auto drive nudge');

    const stall = setup('note-stall', false, false);
    ids.push(stall.id);
    stall.rt.checkManagerStall('done');
    assert.equal(db.attention.open(stall.id).length, 1, 'a wake-less note must not hide the manager stall');

    const work = setup('note-work', true, true);
    ids.push(work.id);
    work.rt.drive();
    await settle();
    assert.equal(work.sent.length, 0, 'control: a wake-up message to the developer is real pending work; no manager nudge');
  } finally {
    for (const id of ids) await disposeRuntime(id);
  }
});

test('a transport refusal with a provider error takes the retry/limit path', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const ids: string[] = [];
  const setup = (name: string, send: () => Promise<void>) => {
    const p = db.projects.create(name, join(home, name), { ...settings(), autopilot: true });
    ids.push(p.id);
    const rt = runtime(p.id) as any;
    rt.agents.developer = { state: 'idle', canSteer: true, approvals: new Map(), pid: () => null, send, stop: async () => {}, status: () => ({}) };
    db.messages.add(p.id, { sender: 'user', recipient: 'developer', kind: 'user', text: 'carry on', wake: true });
    return { rt, projectId: p.id };
  };
  try {
    const ok = setup('send-ok', async () => {});
    await ok.rt.pump('developer');
    assert.equal(ok.rt.project.hold, null, 'control: no pause');
    assert.equal(db.messages.pending(ok.projectId, 'developer').length, 0, 'control: the message was delivered');

    const limit = setup('send-limit', async () => {
      throw new Error('turn/start failed: usage limit reached');
    });
    await limit.rt.pump('developer');
    assert.equal(limit.rt.project.hold?.reason, 'limit', 'a usage limit refused at send must pause the project');
    assert.equal(db.messages.pending(limit.projectId, 'developer').length, 1, 'the refused message stays queued for after the pause');

    const transient = setup('send-transient', async () => {
      throw new Error('API Error: 503 Service Unavailable');
    });
    await transient.rt.pump('developer');
    assert.equal(transient.rt.status('developer').retry?.n, 1, 'a temporary provider error is retried');

    const task = setup('send-task', async () => {
      throw new Error('agent not running');
    });
    await task.rt.pump('developer');
    assert.equal(task.rt.project.hold, null, 'control: a dead transport is not a provider failure');
    assert.equal(task.rt.status('developer').retry, null, 'control: no provider retry for a task error');
  } finally {
    mock.timers.reset();
    for (const id of ids) await disposeRuntime(id);
  }
});

test('the task checkpoint is recorded before the developer can start editing', async () => {
  // The checkpoint is the baseline every diff and observation uses. dispatch() used to start it with `void`
  // and then post the task, which pumps the developer synchronously — the agent's first edit could land while
  // the checkpoint's git snapshot was still running and be recorded as "already there".
  const repo = mkdtempSync(join(tmpdir(), 'sd-checkpoint-race-'));
  writeFileSync(join(repo, 'README.md'), '# repo\n');
  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, 'config', 'user.email', 'test@example.com']);
  execFileSync('git', ['-C', repo, 'config', 'user.name', 'Test']);
  execFileSync('git', ['-C', repo, 'add', 'README.md']);
  execFileSync('git', ['-C', repo, 'commit', '-qm', 'init']);
  const project = db.projects.create('checkpoint-race', repo, settings());
  const task = db.tasks.create(project.id, { title: 'P01 — checkpoint baseline', status: 'todo' }, 'user');
  const rt = runtime(project.id) as any;
  rt.agents.developer = {
    state: 'idle',
    canSteer: true,
    approvals: new Map(),
    pid: () => null,
    send: async () => {
      writeFileSync(join(repo, 'agent-work.txt'), 'the agent started working\n');
    },
    stop: async () => {},
    status: () => ({}),
  };
  try {
    rt.dispatch('Implement the fix', task.id, 'user');
    let cp: any = null;
    for (let i = 0; i < 200 && !cp; i++) {
      const e = db.evidence.forTask(project.id, task.id).find((x) => x.kind === 'checkpoint');
      if (!e) await new Promise((r) => setTimeout(r, 25));
      else cp = e.data;
    }
    assert.ok(cp, 'the dispatch recorded a checkpoint');
    assert.ok(!(cp.dirty ?? []).includes('agent-work.txt'), 'the baseline must not contain the agent file as a pre-existing change');
    assert.ok(!('agent-work.txt' in (cp.state ?? {})), 'the baseline must not carry a signature for the agent file');
  } finally {
    await disposeRuntime(project.id);
  }
});

test('a pause during an in-flight delivery waits for the turn to start', async () => {
  // Codex sets 'working' only after turn/start resolves. While agent.send() is awaiting that, busyRoles() used
  // to see 'idle', so a pause declared the project paused, posted no pause instruction, and the turn started
  // anyway. The handover itself must count as busy.
  const project = db.projects.create('inflight-pause', mkdtempSync(join(tmpdir(), 'sd-inflight-repo-')), settings() as any);
  const rt = runtime(project.id) as any;
  const sends: string[] = [];
  let release!: () => void;
  const agent: any = {
    state: 'idle',
    canSteer: true,
    approvals: new Map(),
    pid: () => null,
    send: async (text: string) => {
      sends.push(text);
      if (sends.length === 1) {
        await new Promise<void>((r) => {
          release = () => {
            agent.state = 'working';
            r();
          };
        });
      }
    },
    stop: async () => {},
    status: () => ({}),
    interrupt: async () => {},
  };
  try {
    rt.agents.developer = agent;
    db.messages.add(project.id, { sender: 'user', recipient: 'developer', kind: 'user', text: 'carry on', wake: true });
    const pumping = rt.pump('developer');
    await new Promise((r) => setImmediate(r));
    assert.equal(sends.length, 1, 'setup: the delivery is in flight');

    await rt.hold(false);
    assert.equal(rt.project.hold?.state, 'pausing', 'a pause must wait for the in-flight delivery');
    assert.ok((rt.project.hold?.interrupted ?? []).includes('developer'), 'the in-flight role must be marked interrupted');

    release();
    await pumping;
    assert.ok(sends.length >= 2, 'the pause instruction must reach the agent after the turn starts');
  } finally {
    await disposeRuntime(project.id);
  }
});

test('a structured provider error pauses the project even with a generic message', async () => {
  // Codex sends the failure code next to the message; a generic "turn failed" must still be classified by
  // codexErrorInfo (usage limit), not by the text alone.
  mock.timers.enable({ apis: ['setTimeout'] });
  const project = db.projects.create('structured-limit', mkdtempSync(join(tmpdir(), 'sd-structured-repo-')), settings());
  const rt = runtime(project.id) as any;
  try {
    rt.agents.developer = {
      state: 'idle',
      canSteer: true,
      approvals: new Map(),
      pid: () => null,
      send: async () => {
        const err = new Error('turn failed');
        (err as any).codexErrorInfo = 'usageLimitExceeded';
        throw err;
      },
      stop: async () => {},
      status: () => ({}),
    };
    db.messages.add(project.id, { sender: 'user', recipient: 'developer', kind: 'user', text: 'carry on', wake: true });
    await rt.pump('developer');
    assert.equal(rt.project.hold?.reason, 'limit', 'a structured usage limit must pause the project');
  } finally {
    mock.timers.reset();
    await disposeRuntime(project.id);
  }
});

test('a task renamed and closed in one action records the new title', async () => {
  // The task form and kanban_update write the row and then call setTaskStatus() with the object they loaded
  // before that write; the closure point must carry the current title, not the pre-edit snapshot.
  const repo = mkdtempSync(join(tmpdir(), 'sd-point-title-'));
  writeFileSync(join(repo, 'README.md'), '# repo\n');
  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, 'config', 'user.email', 'test@example.com']);
  execFileSync('git', ['-C', repo, 'config', 'user.name', 'Test']);
  execFileSync('git', ['-C', repo, 'add', 'README.md']);
  execFileSync('git', ['-C', repo, 'commit', '-qm', 'init']);
  const project = db.projects.create('point-title', repo, settings());
  const task = db.tasks.create(project.id, { title: 'Old title', status: 'todo' }, 'user');
  const rt = runtime(project.id) as any;
  try {
    const stale = db.tasks.get(task.id)!;
    db.tasks.update(task.id, { title: 'New title' }, 'user');
    rt.setTaskStatus(stale, 'done', 'user');
    let point: any = null;
    for (let i = 0; i < 150 && !point; i++) {
      point = (db.kv.get<any[]>(`points:${project.id}`) ?? []).find((p) => p.taskId === task.id) ?? null;
      if (!point) await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(point, 'the closure point was recorded');
    assert.equal(point.title, 'New title', 'the point must use the task title after the caller update');
  } finally {
    await disposeRuntime(project.id);
  }
});

test('a stale subagent row does not override the CLI explicit empty background list', async () => {
  const { PtyAgent } = await import('../../server/agents/pty.ts');
  const row = (projectId: string, id: string) => ({
    id,
    projectId,
    role: 'developer' as const,
    agentType: 'Explore',
    description: 'missed SubagentStop',
    prompt: 'look around',
    status: 'running' as const,
    startedAt: Date.now(),
    endedAt: null,
    lastMessage: null,
    toolCalls: 1,
    lastTool: 'bash',
    transcriptPath: null,
    threadId: null,
  });
  const setup = (name: string) => {
    const p = db.projects.create(name, join(home, name), settings());
    const rt = runtime(p.id) as any;
    const agent = new PtyAgent(
      rt.host('developer'),
      { adapter: 'claude', model: null, effort: null, permission: 'auto' },
      { cmd: '/bin/true', args: [], completion: 'claude-hooks' },
    );
    rt.agents.developer = agent;
    return { p, agent };
  };
  const ids: string[] = [];
  try {
    const stale = setup('stop-stale');
    ids.push(stale.p.id);
    db.subagents.upsert(row(stale.p.id, 'stale-sub'));
    stale.agent.handleHook('Stop', { session_id: 's', background_tasks: [], last_assistant_message: 'done' });
    assert.equal(stale.agent.state, 'idle', 'the CLI says no background tasks; a stale row must not pin the turn');

    const real = setup('stop-real');
    ids.push(real.p.id);
    db.subagents.upsert(row(real.p.id, 'real-sub'));
    real.agent.handleHook('Stop', { session_id: 's', background_tasks: [{ id: 't1' }], last_assistant_message: 'done' });
    assert.equal(real.agent.state, 'working', 'a listed background task still holds the turn open');

    const old = setup('stop-old');
    ids.push(old.p.id);
    db.subagents.upsert(row(old.p.id, 'old-sub'));
    old.agent.handleHook('Stop', { session_id: 's', last_assistant_message: 'done' });
    assert.equal(old.agent.state, 'working', 'without a payload list the subagent rows still hold the turn open');
  } finally {
    for (const id of ids) await disposeRuntime(id);
  }
});

test('background shell commands hold the turn only for a grace period; subagents hold it until they end', async () => {
  const { PtyAgent, BACKGROUND_SHELL_GRACE } = await import('../../server/agents/pty.ts');
  const saved = BACKGROUND_SHELL_GRACE.ms;
  BACKGROUND_SHELL_GRACE.ms = 40;
  const setup = (name: string) => {
    const p = db.projects.create(name, join(home, name), settings());
    const rt = runtime(p.id) as any;
    const ends: any[] = [];
    const host = rt.host('developer');
    host.onTurnEnd = (info: any) => ends.push(info);
    const agent = new PtyAgent(host, { adapter: 'claude', model: null, effort: null, permission: 'auto' }, { cmd: '/bin/true', args: [], completion: 'claude-hooks' });
    rt.agents.developer = agent;
    return { p, agent, ends };
  };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const ids: string[] = [];
  try {
    const dev = setup('bg-shell-dev-server');
    ids.push(dev.p.id);
    const server = { id: 'b1', type: 'shell', status: 'running', description: 'Start the local dev stack', command: 'make dev' };
    dev.agent.handleHook('Stop', { session_id: 's', background_tasks: [server], last_assistant_message: 'done, dev stack is up' });
    assert.equal(dev.agent.state, 'working', 'a backgrounded command may still finish and wake Claude');
    // Claude Code runs a helper agent right after a turn ends; its SubagentStop is not the main agent resuming.
    dev.agent.handleHook('SubagentStart', { session_id: 's', agent_id: 'h1', agent_type: 'helper' });
    dev.agent.handleHook('SubagentStop', { session_id: 's', agent_id: 'h1', agent_type: 'helper' });
    dev.agent.handleHook('PreToolUse', { session_id: 's', agent_id: 'h1', tool_name: 'Read', tool_input: {} });
    await wait(120);
    assert.equal(dev.agent.state, 'idle', 'a command that never ends (a dev server) must not pin the turn');
    assert.equal(dev.ends.length, 1);
    assert.equal(dev.ends[0].lastMessage, 'done, dev stack is up');

    const resumed = setup('bg-shell-finished');
    ids.push(resumed.p.id);
    resumed.agent.handleHook('Stop', { session_id: 's', background_tasks: [{ ...server, command: 'make check' }], last_assistant_message: 'waiting' });
    resumed.agent.handleHook('PreToolUse', { session_id: 's', tool_name: 'Read', tool_input: {} });
    await wait(120);
    assert.equal(resumed.agent.state, 'working', 'Claude woke up when the command finished; its own Stop ends the turn');
    assert.equal(resumed.ends.length, 0);
    resumed.agent.handleHook('Stop', { session_id: 's', background_tasks: [], last_assistant_message: 'checks passed' });
    assert.equal(resumed.agent.state, 'idle');
    assert.equal(resumed.ends.length, 1);

    const sub = setup('bg-subagent');
    ids.push(sub.p.id);
    sub.agent.handleHook('Stop', { session_id: 's', background_tasks: [server, { id: 'a1', type: 'agent', status: 'running' }], last_assistant_message: 'x' });
    await wait(120);
    assert.equal(sub.agent.state, 'working', 'a running subagent still holds the turn open');
    assert.equal(sub.ends.length, 0);
  } finally {
    BACKGROUND_SHELL_GRACE.ms = saved;
    for (const id of ids) await disposeRuntime(id);
  }
});

test('a wait loop left in the background does not hold a reported turn or new work', async () => {
  const { PtyAgent, BACKGROUND_SHELL_GRACE } = await import('../../server/agents/pty.ts');
  const saved = BACKGROUND_SHELL_GRACE.ms;
  BACKGROUND_SHELL_GRACE.ms = 60_000; // only an early end can finish these turns within the test
  const setup = (name: string) => {
    const p = db.projects.create(name, join(home, name), settings());
    const rt = runtime(p.id) as any;
    const ends: any[] = [];
    const host = rt.host('developer');
    host.onTurnEnd = (info: any) => ends.push(info);
    const agent = new PtyAgent(host, { adapter: 'claude', model: null, effort: null, permission: 'auto' }, { cmd: '/bin/true', args: [], completion: 'claude-hooks' });
    rt.agents.developer = agent;
    return { p, rt, agent, ends };
  };
  const loop = { id: 'b1', type: 'shell', status: 'running', description: 'Wait until test-affected finishes', command: 'while pgrep -f test-affected; do sleep 5; done' };
  const monitor = { id: 'm1', type: 'monitor', status: 'running', description: 'Wait for make ci to finish' };
  const ids: string[] = [];
  try {
    const control = setup('bg-wait-control');
    ids.push(control.p.id);
    control.agent.handleHook('Stop', { session_id: 's', background_tasks: [loop, monitor], last_assistant_message: 'waiting for tests' });
    assert.equal(control.agent.state, 'working', 'control: no report and nothing waiting, the command may still wake Claude');
    assert.equal(control.ends.length, 0);

    const reported = setup('bg-wait-reported');
    ids.push(reported.p.id);
    reported.rt.devTurn.reported = true;
    reported.agent.handleHook('Stop', { session_id: 's', background_tasks: [loop, monitor], last_assistant_message: 'reported #313' });
    assert.equal(reported.agent.state, 'idle', 'after report, a wait loop/monitor must not keep the manager waiting');
    assert.equal(reported.ends.length, 1);
    assert.equal(reported.ends[0].lastMessage, 'reported #313');

    const queued = setup('bg-wait-new-work');
    ids.push(queued.p.id);
    queued.agent.handleHook('Stop', { session_id: 's', background_tasks: [loop], last_assistant_message: 'waiting' });
    assert.equal(queued.agent.state, 'working');
    queued.rt.post({ sender: 'manager', recipient: 'developer', kind: 'task', text: 'next task' });
    for (let i = 0; i < 20 && !queued.ends.length; i++) await new Promise((r) => setTimeout(r, 5));
    assert.equal(queued.ends.length, 1, 'new work for the developer ends a turn held only by background commands');
  } finally {
    BACKGROUND_SHELL_GRACE.ms = saved;
    for (const id of ids) await disposeRuntime(id);
  }
});

test('a message is not typed into an open approval dialog', async () => {
  const project = db.projects.create('waiting-steer', mkdtempSync(join(tmpdir(), 'sd-waiting-steer-')), settings());
  const rt = runtime(project.id) as any;
  const sends: string[] = [];
  try {
    rt.agents.developer = {
      state: 'waiting',
      canSteer: true,
      approvals: new Map(),
      pid: () => null,
      send: async (text: string) => {
        sends.push(text);
      },
      stop: async () => {},
      status: () => ({}),
    };
    db.messages.add(project.id, { sender: 'user', recipient: 'developer', kind: 'user', text: 'hello while approving', steer: true, wake: true });
    await rt.pump('developer');
    assert.equal(sends.length, 0, 'the approval dialog must not receive the text');
    assert.equal(db.messages.pending(project.id, 'developer').length, 1, 'the message waits for the turn to resume');

    rt.agents.developer.state = 'working';
    await rt.pump('developer');
    assert.equal(sends.length, 1, 'the message is delivered once the dialog is resolved');
    assert.equal(db.messages.pending(project.id, 'developer').length, 0);
  } finally {
    await disposeRuntime(project.id);
  }
});

test('a pending settings restart stops steering agent notes so the turn can end', async () => {
  const ids: string[] = [];
  const settle = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  const make = async (name: string, pending: boolean) => {
    const p = db.projects.create(name, join(home, name), settings());
    ids.push(p.id);
    const rt = runtime(p.id) as any;
    const sent: string[] = [];
    rt.agents.developer = { state: 'working', canSteer: true, send: async (t: string) => void sent.push(t), stop: async () => {} };
    rt.broadcastStatus = () => {};
    rt.broadcastRuntime = () => {};
    rt.scheduleDrive = () => {};
    rt.pendingRestart.developer = pending;
    return { rt, sent };
  };
  try {
    const control = await make('steer-restart-control', false);
    control.rt.post({ sender: 'manager', recipient: 'developer', kind: 'note', text: 'keep going', steer: true });
    await settle();
    assert.equal(control.sent.length, 1, 'control: a manager note steers into a working turn');

    const target = await make('steer-restart-target', true);
    target.rt.post({ sender: 'manager', recipient: 'developer', kind: 'note', text: 'keep going', steer: true });
    await settle();
    assert.equal(target.sent.length, 0, 'a manager note must wait while a settings restart is pending');
    assert.equal(db.messages.pending(target.rt.project.id, 'developer').length, 1, 'the note stays pending for after the restart');
    await target.rt.userMessage('developer', 'from the user');
    await settle();
    assert.equal(target.sent.length, 1, "the user's own words still steer in");
  } finally {
    for (const id of ids) await disposeRuntime(id);
  }
});

test("a late answer to the user's list carries the question, its reason and its age", async () => {
  const p = db.projects.create('late-answer', join(home, 'late-answer'), settings());
  const rt = runtime(p.id) as any;
  rt.broadcastStatus = () => {};
  rt.startAgent = async () => {}; // the answer wakes the manager: never launch a real CLI from a unit test
  try {
    const a = rt.requestUser('manager', 'P03 is done, 7 tasks wait in P04 (developer asked)', 'Start P04?', ['Yes', 'Summary first']);
    const fresh = await import('../../server/orchestrator.ts');
    const quick = fresh.answerText(a, 'Yes');
    assert.match(quick, new RegExp(`question #${a.id}`));
    assert.match(quick, /Question: Start P04\?/);
    assert.match(quick, /Your reason then: P03 is done, 7 tasks wait in P04 \(developer asked\)/);
    assert.match(quick, /Options you offered: Yes \| Summary first/);
    assert.match(quick, /Answer: Yes/);
    assert.doesNotMatch(quick, /ago/, 'control: a prompt answer needs no age note');
    const late = fresh.answerText({ ...a, createdAt: Date.now() - 5 * 3600_000 }, 'Yes');
    assert.match(late, /asked .+ ago; check whether it still applies/, 'a late answer says how old the question is');

    await rt.answerAttention(a.id, 'Yes');
    const sent = db.messages.pending(p.id, 'manager').at(-1);
    assert.match(sent?.text ?? '', /Your reason then: P03 is done/, 'the delivered message is the full one');
  } finally {
    await disposeRuntime(p.id);
  }
});

test('an accepted verdict leaves the task checklist ticked on the board', async () => {
  const p = db.projects.create('verdict-ticks', join(home, 'verdict-ticks'), settings());
  const rt = runtime(p.id) as any;
  try {
    const t = db.tasks.create(p.id, { title: 'Login', description: 'Goal\n- [ ] Form works\n- [ ] Error shown', status: 'review' }, 'manager');
    rt.verifyTask('auditor', t.id, 'pass', 'ok', [
      { item: 'Form works', ok: true },
      { item: 'Error shown', ok: true },
    ]);
    const after = db.tasks.get(t.id)!;
    assert.equal(after.description, 'Goal\n- [x] Form works\n- [x] Error shown');
    assert.equal(after.status, 'done');
  } finally {
    await disposeRuntime(p.id);
  }
});

test('a manager answer to another role keeps the developer question pending', async () => {
  const enabledAuditor = () => ({ ...settings(), auditor: true });
  const control = db.projects.create('answer-target-control', join(home, 'answer-target-control'), enabledAuditor());
  const target = db.projects.create('answer-target-wrong', join(home, 'answer-target-wrong'), enabledAuditor());
  const controlRt = runtime(control.id) as any;
  const targetRt = runtime(target.id) as any;
  try {
    for (const [rt, label] of [[controlRt, 'control'], [targetRt, 'target']] as const) {
      rt.agents.developer = new IdleAgent(rt.host('developer'), rt.effective('developer'));
      assert.equal(rt.status('developer').state, 'idle', `${label}: idle developer harness`);
    }

    controlRt.sendMessage('developer', 'manager', 'question', 'CONTROL-QUESTION', null);
    assert.match(controlRt.status('developer').activity, /CONTROL-QUESTION/);
    controlRt.sendMessage('manager', 'developer', 'answer', 'yes', null);
    assert.doesNotMatch(controlRt.status('developer').activity, /CONTROL-QUESTION/, 'correct target clears the question');

    targetRt.sendMessage('developer', 'manager', 'question', 'TARGET-QUESTION', null);
    assert.match(targetRt.status('developer').activity, /TARGET-QUESTION/);
    targetRt.sendMessage('manager', 'auditor', 'answer', 'not-for-developer', null);
    assert.match(
      targetRt.status('developer').activity,
      /TARGET-QUESTION/,
      'a manager answer to another role must not clear the developer question',
    );
  } finally {
    await disposeRuntime(control.id);
    await disposeRuntime(target.id);
  }
});
