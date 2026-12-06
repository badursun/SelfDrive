import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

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

after(() => rmSync(home, { recursive: true, force: true }));

test('task points report uncommitted paths and rename destinations', async () => {
  const control = makeRepo();
  writeFileSync(join(control, 'plain.txt'), 'new');
  await recordClosure('control', control, task(1), 'user');
  assert.deepEqual(taskPoints('control')[0].dirty, ['plain.txt'], 'untracked file path is reported');

  const target = makeRepo();
  git(target, 'mv', 'old.txt', 'new.txt');
  await recordClosure('target', target, task(2), 'user');
  assert.deepEqual(taskPoints('target')[0].dirty, ['new.txt'], 'an uncommitted rename reports its destination path');
});

test('task points unquote porcelain paths with spaces', async () => {
  const untracked = makeRepo();
  writeFileSync(join(untracked, 'a b.txt'), 'new');
  await recordClosure('quoted', untracked, task(3), 'user');
  assert.deepEqual(taskPoints('quoted')[0].dirty, ['a b.txt'], 'a quoted untracked path is a real working-tree path');

  const renamed = makeRepo();
  git(renamed, 'mv', 'old.txt', 'new name.txt');
  await recordClosure('quoted-rename', renamed, task(4), 'user');
  assert.deepEqual(taskPoints('quoted-rename')[0].dirty, ['new name.txt'], 'a quoted rename destination is unquoted');
});

test('task points keep only the destination of a worktree rename made with git add -N', async (t) => {
  const repos: string[] = [];
  t.after(() => {
    for (const dir of repos) rmSync(dir, { recursive: true, force: true });
  });
  const repo = () => {
    const dir = makeRepo();
    repos.push(dir);
    return dir;
  };
  const dirty = async (projectId: string, cwd: string, id: number) => {
    await recordClosure(projectId, cwd, task(id), 'user');
    const points = taskPoints(projectId);
    assert.equal(points.length, 1, `setup: recordClosure must record a point for ${projectId}`);
    return points[0].dirty;
  };

  // Control: an index rename whose destination is also modified in the worktree uses "RM".
  const control = repo();
  git(control, 'mv', 'old.txt', 'renamed.md');
  writeFileSync(join(control, 'renamed.md'), 'changed');
  assert.deepEqual(await dirty('worktree-rename-control', control, 5), ['renamed.md'], 'control: staged rename modified in worktree');

  // With "-z", " R renamed.md<NUL>old.txt<NUL>" carries the source as a separate record;
  // an R/C in either status column must make the parser skip that source.
  const target = repo();
  rmSync(join(target, 'old.txt'));
  writeFileSync(join(target, 'renamed.md'), 'old');
  git(target, 'add', '-N', 'renamed.md');
  assert.deepEqual(
    await dirty('worktree-rename-target', target, 6),
    ['renamed.md'],
    'FAIL: a worktree rename in the second status column left its source record as a bogus dirty path',
  );
});
