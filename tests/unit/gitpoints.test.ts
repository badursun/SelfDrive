import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'sd-gitpoints-'));
mkdirSync(home, { recursive: true });
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

const { recordClosure, taskPoints } = await import('../../server/gitpoints.ts');

const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: gitEnv }).trim();
const makeRepo = () => {
  const cwd = mkdtempSync(join(tmpdir(), 'sd-gitpoints-repo-'));
  git(cwd, 'init', '-q', '-b', 'main');
  writeFileSync(join(cwd, 'old.txt'), 'old');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-q', '-m', 'start');
  return cwd;
};
const task = (id: number) => ({ id, title: `P01 — probe ${id}`, projectId: 'x' }) as any;

test('task points report uncommitted paths and rename destinations', async (t) => {
  t.after(() => rmSync(home, { recursive: true, force: true }));

  const control = makeRepo();
  writeFileSync(join(control, 'plain.txt'), 'new');
  await recordClosure('control', control, task(1), 'user');
  assert.deepEqual(taskPoints('control')[0].dirty, ['plain.txt'], 'untracked file path is reported');

  const target = makeRepo();
  git(target, 'mv', 'old.txt', 'new.txt');
  await recordClosure('target', target, task(2), 'user');
  assert.deepEqual(taskPoints('target')[0].dirty, ['new.txt'], 'an uncommitted rename reports its destination path');
});
