import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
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

test('skill migration refuses catalog paths outside the skill folders', async () => {
  const originalHome = process.env.SELFDRIVE_HOME;
  const root = mkdtempSync(join(tmpdir(), 'sd-skill-migrate-'));
  const data = join(root, 'data');
  mkdirSync(join(root, 'server'), { recursive: true });
  mkdirSync(join(root, 'skills', 'legacy-skill'), { recursive: true });
  mkdirSync(data, { recursive: true });
  for (const f of ['config.ts', 'skills.ts', 'types.ts']) cpSync(join(process.cwd(), 'server', f), join(root, 'server', f));
  writeFileSync(join(root, 'package.json'), '{"type":"module"}\n');
  writeFileSync(join(root, 'skills', 'legacy-skill', 'SKILL.md'), '# legacy\n');
  mkdirSync(join(root, 'outside'), { recursive: true });
  writeFileSync(join(root, 'outside', 'SKILL.md'), '# outside\n');
  writeFileSync(
    join(root, 'skills', 'catalog.json'),
    JSON.stringify(
      {
        skills: [
          { id: 'legacy-valid', title: 'Valid', summary: '', source: 'test', license: 'MIT', dirs: ['legacy-skill'], origin: 'user', use: {} },
          { id: 'legacy-traversal', title: 'Traversal', summary: '', source: 'test', license: 'MIT', dirs: ['../outside'], origin: 'user', use: {} },
        ],
        overrides: {},
      },
      null,
      2,
    ) + '\n',
  );

  try {
    process.env.SELFDRIVE_HOME = data;
    const mod = await import(pathToFileURL(join(root, 'server', 'skills.ts')).href);
    assert.equal(mod.migrateUserSkills(), 2, 'both legacy entries are migrated');
    assert.ok(existsSync(join(data, 'skills', 'legacy-skill', 'SKILL.md')), 'control: a valid folder migrates');
    assert.equal(existsSync(join(root, 'skills', 'legacy-skill')), false, 'control: its source folder is removed');
    assert.ok(existsSync(join(root, 'outside', 'SKILL.md')), 'a folder outside skills must not be deleted');
    assert.equal(existsSync(join(data, 'outside', 'SKILL.md')), false, 'a folder outside skills must not be copied');
    assert.deepEqual(mod.userCatalog().skills.find((s) => s.id === 'legacy-traversal')?.dirs ?? [], [], 'unsafe dirs are dropped from the migrated entry');
  } finally {
    if (originalHome === undefined) delete process.env.SELFDRIVE_HOME;
    else process.env.SELFDRIVE_HOME = originalHome;
    rmSync(root, { recursive: true, force: true });
  }
});
