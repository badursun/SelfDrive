import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.SELFDRIVE_HOME = mkdtempSync(join(tmpdir(), 'sd-prompts-'));
const db = await import('../../server/db.ts');
const { auditorPrompt, developerPrompt, managerPrompt } = await import('../../server/prompts.ts');

const dir = join(process.env.SELFDRIVE_HOME!, 'p');
mkdirSync(dir);
const created = db.projects.create('prompts', dir, {} as any);
const project = db.projects.get(created.id)!;

test('manager and developer are told to do what the user asked, not a "safer" variant', () => {
  for (const prompt of [managerPrompt(project, project.settings), developerPrompt(project, project.settings)]) {
    assert.match(prompt, /The user's words are the specification/);
    assert.match(prompt, /no passwords or login screens/);
    assert.doesNotMatch(prompt, /pick the safest/, 'the old tie-break turned requests into locked-down versions');
    assert.doesNotMatch(prompt, /maximum verification/);
  }
  assert.match(auditorPrompt(project, project.settings), /something they did not ask for\s+that was added anyway/);
});

test("the user's standing instructions come before the default rules and say they win", () => {
  const s = { ...project.settings, instructions: { manager: 'MGR-RULE-42', developer: 'DEV-RULE-42', auditor: 'AUD-RULE-42' } };
  const cases: [string, string, string][] = [
    [managerPrompt(project, s), 'MGR-RULE-42', '## When the user asks for something'],
    [developerPrompt(project, s), 'DEV-RULE-42', '## How you work'],
    [auditorPrompt(project, s), 'AUD-RULE-42', '## How you work'],
  ];
  for (const [prompt, rule, defaults] of cases) {
    assert.equal(prompt.split(rule).length, 2, `${rule} appears exactly once`);
    assert.ok(prompt.indexOf(rule) < prompt.indexOf(defaults), `${rule} precedes the default rules`);
    assert.match(prompt, /standing instructions \(they override every default rule/);
  }
  // Control: without instructions there is no empty heading.
  assert.doesNotMatch(managerPrompt(project, project.settings), /standing instructions/);
});
