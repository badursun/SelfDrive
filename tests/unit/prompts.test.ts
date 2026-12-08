import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.SELFDRIVE_HOME = mkdtempSync(join(tmpdir(), 'sd-prompts-'));
const db = await import('../../server/db.ts');
const { auditorPrompt, defaultRules, developerPrompt, managerPrompt, rulesHash } = await import('../../server/prompts.ts');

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

test("the user's standing instructions come right after the rules, before the generated part, and say they win", () => {
  const s = { ...project.settings, instructions: { manager: 'MGR-RULE-42', developer: 'DEV-RULE-42', auditor: 'AUD-RULE-42' } };
  const cases: [string, string, string][] = [
    [managerPrompt(project, s), 'MGR-RULE-42', '## When the user asks for something'],
    [developerPrompt(project, s), 'DEV-RULE-42', '## How you work'],
    [auditorPrompt(project, s), 'AUD-RULE-42', '## How you work'],
  ];
  for (const [prompt, rule, defaults] of cases) {
    assert.equal(prompt.split(rule).length, 2, `${rule} appears exactly once`);
    assert.ok(prompt.indexOf(defaults) < prompt.indexOf(rule), `${rule} follows the rules`);
    assert.ok(prompt.indexOf(rule) < prompt.indexOf('## SelfDrive tools'), `${rule} precedes the generated part`);
    assert.match(prompt, /standing instructions \(they override every default rule/);
  }
  // Control: without instructions there is no empty heading.
  assert.doesNotMatch(managerPrompt(project, project.settings), /standing instructions/);
});

test("a project's own version of a role's rules replaces the default; the generated part stays", () => {
  const def = defaultRules('developer', project, project.settings);
  const s = { ...project.settings, promptOverride: { ...project.settings.promptOverride, developer: 'You are a fast developer. CUSTOM-RULES-7' } };
  const p = developerPrompt(project, s);
  assert.match(p, /^You are a fast developer\. CUSTOM-RULES-7/);
  assert.ok(!p.includes(def.slice(0, 200)), 'the default rules are gone');
  assert.match(p, /## SelfDrive tools/, 'tools are still listed');
  assert.match(p, /## Language/);
  assert.match(p, /No server is recorded/);
  // other roles keep their defaults
  assert.ok(managerPrompt(project, s).startsWith(defaultRules('manager', project, s)));
  assert.equal(rulesHash(def), rulesHash(`  ${def}\n`), 'hash ignores surrounding whitespace');
});

test('servers and the refusal explanation are in every prompt', () => {
  const s = { ...project.settings, servers: [{ id: 'a', name: 'Ahmet', aliases: ['ahmetin sunucusu'], env: 'production' as const, host: 'h', user: 'u', port: null, keyPath: '', path: '', deploy: '', notes: '' }] };
  for (const p of [managerPrompt(project, s), developerPrompt(project, s), auditorPrompt(project, s)]) {
    assert.match(p, /- Ahmet \[PRODUCTION\] also called: ahmetin sunucusu/);
    assert.match(p, /server_resolve/);
    assert.match(p, /\[SelfDrive guard\]/);
    assert.match(p, /Your permission mode, chosen by the user in SelfDrive, is "/);
  }
});
