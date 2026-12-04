import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
// SELFDRIVE_HOME points at a temporary folder (see the "test" script), so the user catalog starts empty.
import { bundledCatalog, catalog, USER_SKILLS_DIR, userCatalog } from '../../server/skills.ts';

test('the repository ships bundled skills only', () => {
  const bundled = bundledCatalog();
  assert.ok(bundled.length > 0);
  assert.ok(bundled.every((s) => s.origin !== 'user'));
});

test('user skills and edits live outside the repository', () => {
  assert.ok(USER_SKILLS_DIR.startsWith(process.env.SELFDRIVE_HOME ?? '~'), USER_SKILLS_DIR);
  assert.ok(!USER_SKILLS_DIR.startsWith(process.cwd()));
  assert.deepEqual(userCatalog(), { skills: [], overrides: {} });
  assert.equal(catalog().length, bundledCatalog().length);
});

test('every bundled skill has its folder and a SKILL.md', () => {
  for (const s of bundledCatalog()) for (const d of s.dirs) assert.ok(existsSync(`skills/${d}/SKILL.md`), `${s.id}: skills/${d}/SKILL.md`);
});
