import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { checkpoint, observe, runChecks } from '../../server/verify.ts';

const cwd = mkdtempSync(join(tmpdir(), 'sd-verify-'));
const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};
const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: gitEnv }).trim();

test('runChecks executes a passing check with a shell available on this platform', async () => {
  const steps: number[] = [];
  const [ok] = await runChecks(cwd, ['exit 0'], (i) => steps.push(i));
  assert.deepEqual(steps, [0]);
  assert.equal(ok.code, 0);
  assert.equal(ok.ok, true);
});

test('runChecks reports a failing check with its real exit code', async () => {
  const [bad] = await runChecks(cwd, ['exit 7'], () => {});
  assert.equal(bad.code, 7);
  assert.equal(bad.ok, false);
});

test('runChecks force-kills a check that ignores SIGTERM after the timeout', async () => {
  const realTimeout = globalThis.setTimeout;
  const waitReal = (ms: number) => new Promise((resolve) => realTimeout(resolve, ms));
  const dir = mkdtempSync(join(tmpdir(), 'sd-verify-timeout-'));
  const pidFile = join(dir, 'child.pid');
  writeFileSync(
    join(dir, 'ignore-term.mjs'),
    `import { writeFileSync } from 'node:fs';
writeFileSync(process.argv[2], String(process.pid));
process.on('SIGTERM', () => {});
setInterval(() => {}, 1000);
`,
  );
  let settled = false;
  let pid: number | null = null;
  mock.timers.enable({ apis: ['setTimeout'] });
  const pending = runChecks(dir, [`node ${join(dir, 'ignore-term.mjs')} ${pidFile}`], () => {}).then((r) => {
    settled = true;
    return r;
  });

  try {
    for (let i = 0; i < 100 && !existsSync(pidFile); i++) await waitReal(20);
    assert.ok(existsSync(pidFile), 'test child did not start');
    mock.timers.tick(20 * 60_000);
    mock.timers.tick(6_000);
    await waitReal(300);
    assert.equal(settled, true, 'done check did not settle after timeout + SIGKILL grace');
  } finally {
    if (existsSync(pidFile)) {
      pid = Number(readFileSync(pidFile, 'utf8'));
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
    await pending.catch(() => {});
    mock.timers.reset();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('observe reports only changes made after the checkpoint', async (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'sd-observe-git-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'tracked.txt'), 'committed\n');
  git(repo, 'add', 'tracked.txt');
  git(repo, 'commit', '-q', '-m', 'start');

  // Dirt that predates the task: a modified tracked file and two untracked paths (one inside a directory).
  mkdirSync(join(repo, 'existing-dir'));
  writeFileSync(join(repo, 'existing-dir', 'keep.txt'), 'old\n');
  writeFileSync(join(repo, 'old-untracked.txt'), 'old\n');
  writeFileSync(join(repo, 'tracked.txt'), 'pre-existing\n');
  const cp = await checkpoint(repo);
  assert.ok(cp.dirty.includes('tracked.txt'), 'checkpoint must record pre-existing tracked dirt');

  const untouched = await observe(repo, cp, [], 'no code changes');
  assert.deepEqual(untouched.files, [], 'pre-existing dirt must not be reported as in-task work');
  assert.equal(untouched.flags.some((f) => f.level === 'warn'), false, 'a no-change report must not get a false warning');

  writeFileSync(join(repo, 'tracked.txt'), 'task work\n');
  writeFileSync(join(repo, 'old-untracked.txt'), 'task work\n');
  writeFileSync(join(repo, 'existing-dir', 'new.txt'), 'new\n');
  const changed = await observe(repo, cp, [], 'changed files');
  assert.deepEqual(
    new Set(changed.files.map((f) => f.path)),
    new Set(['tracked.txt', 'old-untracked.txt', 'existing-dir/new.txt']),
    'real in-task edits are still reported',
  );

  writeFileSync(join(repo, 'tracked.txt'), 'pre-existing\n');
  writeFileSync(join(repo, 'old-untracked.txt'), 'old\n');
  unlinkSync(join(repo, 'existing-dir', 'new.txt'));
  const restored = await observe(repo, cp, [], 'no code changes');
  assert.deepEqual(restored.files, [], 'restoring the checkpoint state leaves no in-task changes');

  unlinkSync(join(repo, 'old-untracked.txt'));
  const deleted = await observe(repo, cp, [], 'removed a file');
  assert.ok(deleted.files.some((f) => f.path === 'old-untracked.txt'), 'deleting a pre-existing untracked file is in-task work');
});

test('observe still reports files committed during the task', async (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'sd-observe-commit-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'tracked.txt'), 'base\n');
  git(repo, 'add', 'tracked.txt');
  git(repo, 'commit', '-q', '-m', 'start');
  const cp = await checkpoint(repo);

  writeFileSync(join(repo, 'tracked.txt'), 'task work\n');
  git(repo, 'add', 'tracked.txt');
  git(repo, 'commit', '-q', '-m', 'task work');

  const obs = await observe(repo, cp, [], 'committed');
  assert.equal(obs.commits.length, 1, 'the new commit is in the observation');
  assert.ok(obs.files.some((f) => f.path === 'tracked.txt'), 'the committed file is still reported');
});
