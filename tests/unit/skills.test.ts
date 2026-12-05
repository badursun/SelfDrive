import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
// SELFDRIVE_HOME points at a temporary folder (see the "test" script), so the user catalog starts empty.
import { bundledCatalog, catalog, skillInfo, USER_SKILLS_DIR, userCatalog } from '../../server/skills.ts';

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

test('a link inside a skill folder is skipped, not followed', () => {
  // A skill folder is user data. Following a link either lists files the skill does not own (a link out of the
  // folder) or makes statSync fail with ELOOP (link -> .), which throws out of skillInfo and therefore out of
  // the Skills panel and every agent start. skillImport.listFiles() already skips links for the same reason.
  const dir = join(USER_SKILLS_DIR, 'linked');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), '---\nname: linked\ndescription: a skill\n---\n');
  symlinkSync('.', join(dir, 'self'));
  const outside = join(process.env.SELFDRIVE_HOME!, 'outside');
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, 'secret.md'), '# secret\n');
  symlinkSync(outside, join(dir, 'escape'));

  const entry = { id: 'linked', dirs: ['linked'], origin: 'user' } as any;
  try {
    const files = skillInfo(entry).files;
    assert.deepEqual(files, ['linked/SKILL.md'], 'only real files inside the folder are listed');
  } finally {
    // SELFDRIVE_HOME is shared by the whole run: leave no cycle behind for the next file.
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
