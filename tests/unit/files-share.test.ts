import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'sd-files-share-'));
process.env.SELFDRIVE_HOME = join(home, 'data');
process.env.SELFDRIVE_PORT = '4391';
after(() => rmSync(home, { recursive: true, force: true }));

const files = await import('../../server/files.ts');

test('share_file works for a project that has never received a file', () => {
  // The shared-file folder is created by the first upload or share. Resolving it before it existed made the
  // manager's very first share_file in a project fail with ENOENT.
  const proj = join(home, 'proj');
  mkdirSync(proj, { recursive: true });
  writeFileSync(join(proj, 'report.txt'), 'hello');
  writeFileSync(join(proj, '.env'), 'SECRET=1');
  assert.equal(existsSync(join(home, 'data', 'files', 'fresh1')), false);
  const first = files.shareFromDisk('fresh1', proj, 'report.txt');
  assert.equal(first.name, 'report.txt');
  assert.ok(existsSync(first.path));
  assert.equal(files.shareFromDisk('fresh1', proj, first.path).path, first.path, 'a stored file is reused, not copied again');
  assert.throws(() => files.shareFromDisk('fresh2', proj, '.env'), /secret/);
});

test('every uploaded name can be found again, ".." included', () => {
  // findFile refuses stored names containing "..", so saveFile must not keep one: "notes..txt" was stored but
  // then could be neither attached to a message nor previewed.
  for (const name of ['notes..txt', 'a....b.pdf', '...hidden..md', '../../etc/passwd', 'plain.txt']) {
    const s = files.saveFile('up1', name, Buffer.from('data'));
    const f = files.findFile('up1', `${s.id}__${s.name}`);
    assert.ok(f, `${name} -> ${s.name} is found`);
    assert.equal(f.path, s.path);
  }
  assert.equal(files.findFile('up1', 'abcdef__../../etc/passwd'), null);
  assert.equal(files.findFile('up1', 'abcdef__a..b'), null);
});
