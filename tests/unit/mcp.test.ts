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
