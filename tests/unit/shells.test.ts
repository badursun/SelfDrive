import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const root = mkdtempSync(join(homedir(), '.sd-shells-'));
const home = join(root, 'home');
const data = join(root, 'data');
const folder = join(root, 'project');
const file = join(root, 'not-a-directory.txt');
mkdirSync(home);
mkdirSync(data);
mkdirSync(folder);
writeFileSync(file, 'x');
process.env.HOME = home;
process.env.SELFDRIVE_HOME = data;
process.env.SELFDRIVE_PORT = '4391';

const shells = await import('../../server/shells.ts');

test('a shell cwd must be a directory, not just an existing path', async (t) => {
  t.after(() => {
    shells.closeAll();
    rmSync(root, { recursive: true, force: true });
  });

  const control = shells.open(folder);
  assert.equal(control.cwd, folder, 'control: an existing directory is used as the shell cwd');

  const target = shells.open(file);
  assert.equal(target.cwd, homedir(), 'a file path must fall back to the home folder');
});
