import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// The trigger tool writes to the local database; isolate it from other test files.
const home = mkdtempSync(join(tmpdir(), 'sd-mcp-'));
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

const db = await import('../../server/db.ts');
const { TOOLS } = await import('../../server/mcp.ts');
const { createSkill, removeSkill } = await import('../../server/skillImport.ts');
const { runtime, disposeRuntime } = await import('../../server/orchestrator.ts');

const project = db.projects.create('mcp-test', '/tmp', {} as any);
const tool = TOOLS.find((t) => t.name === 'trigger_add')!;
const ctx = {
  projectId: project.id,
  role: 'manager',
  rt: { event() {}, broadcastTriggers() {} },
} as any;

const add = (match: string) =>
  tool.run({ event: 'developer_turn_end', message: 'continue', target: 'developer', match }, ctx);

test('trigger_add rejects repetition over alternation, not only nested quantifiers', () => {
  assert.match(String(add('^developer')), /Trigger #\d+ added/, 'plain regex should be accepted');
  assert.match(String(add('^(developer|manager)')), /Trigger #\d+ added/, 'alternation without repetition should be accepted');

  assert.throws(() => add('(a+)+$'), /nested repetition|repetition/i, 'existing nested-quantifier guard must remain');
  assert.throws(() => add('(a|aa)+$'), /nested repetition|alternation|repetition/i, 'overlapping alternation under repetition must be refused');
  assert.throws(() => add('((a|aa))+'), /nested repetition|alternation|repetition/i, 'nested alternation under repetition must be refused');
});

test('skill_read reports a removed skill cleanly when project settings still name it', () => {
  const readTool = TOOLS.find((t) => t.name === 'skill_read')!;
  const skill = createSkill('Proof Skill', 'A skill for the removed-skill test', '# Proof\n');
  const skillCtx = {
    projectId: project.id,
    role: 'manager',
    rt: { settings: { skills: [skill.id] }, planningActive: false },
  } as any;

  assert.match(String(readTool.run({ id: skill.id }, skillCtx)), /Proof Skill|# Proof|name:/, 'control skill should read');
  removeSkill(skill.id);
  assert.throws(
    () => readTool.run({ id: skill.id }, skillCtx),
    /not available|not found|unknown skill|no longer/i,
    'removed skill must produce a clear error, not a TypeError',
  );
});

test('send_message refuses a task id from another project', async () => {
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
  const mine = db.projects.create('mcp-message-mine', join(home, 'mine'), settings());
  const theirs = db.projects.create('mcp-message-theirs', join(home, 'theirs'), settings());
  const send = TOOLS.find((t) => t.name === 'send_message')!;
  try {
    const rt = runtime(mine.id) as any;
    rt.broadcastStatus = () => {};
    rt.broadcastRuntime = () => {};
    rt.pump = async () => {};
    const ctx = { rt, projectId: mine.id, role: 'manager' } as any;
    const own = db.tasks.create(mine.id, { title: 'P01 — own work' }, 'user');
    const foreign = db.tasks.create(theirs.id, { title: 'P01 — other project work' }, 'user');

    await send.run({ text: 'about own task', kind: 'note', task_id: own.id, to: 'developer' }, ctx);
    const control = db.messages.list(mine.id, 50).find((m) => m.text === 'about own task');
    assert.equal(control?.taskId, own.id, 'control: same-project task reference must be stored');

    assert.throws(
      () => send.run({ text: 'about foreign task', kind: 'note', task_id: foreign.id, to: 'developer' }, ctx),
      /task #\d+ not found/,
      'foreign task id must be refused',
    );
    assert.equal(
      db.messages.list(mine.id, 50).some((m) => m.text === 'about foreign task'),
      false,
      'foreign task reference must not be persisted',
    );
  } finally {
    await disposeRuntime(mine.id);
    await disposeRuntime(theirs.id);
  }
});
