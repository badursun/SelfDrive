import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { checkpoint, observe, runChecks, tickCriteria } from '../../server/verify.ts';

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

test('observe reports paths Git would quote (non-ASCII) verbatim and does not lose them', async (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'sd-observe-quoted-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'ü.txt'), 'base\n');
  writeFileSync(join(repo, 'é.txt'), 'base\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'start');
  writeFileSync(join(repo, 'ü.txt'), 'pre-existing\n');
  writeFileSync(join(repo, 'ç.txt'), 'pre-existing\n');
  const cp = await checkpoint(repo);
  assert.deepEqual((await observe(repo, cp, [], 'no code changes')).files, [], 'pre-existing non-ASCII dirt is not task work');

  writeFileSync(join(repo, 'é.txt'), 'task work\n');
  git(repo, 'add', '--', 'é.txt');
  git(repo, 'commit', '-q', '-m', 'task work');
  writeFileSync(join(repo, 'ñ.txt'), 'new\n');
  writeFileSync(join(repo, 'ü.txt'), 'task work\n');
  const obs = await observe(repo, cp, [], 'changed files');
  assert.deepEqual(
    obs.files.map((f) => `${f.status} ${f.path}`).sort(),
    ['? ñ.txt', 'M é.txt', 'M ü.txt'],
    'committed, edited and new non-ASCII paths are all reported, unquoted',
  );
});

test('observe keeps old checkpoints without signatures working for non-ASCII untracked paths', async (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'sd-observe-legacy-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'base.txt'), 'base\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'start');
  writeFileSync(join(repo, 'ğ.txt'), 'pre-existing\n');
  // Older versions stored only `dirty`, as Git's porcelain (C-quoted) paths.
  const legacy = { head: git(repo, 'rev-parse', 'HEAD'), dirty: [git(repo, 'status', '--porcelain').slice(3)], ts: Date.now() };
  assert.deepEqual((await observe(repo, legacy, [], 'no code changes')).files, [], 'pre-existing untracked path is not task work');
  writeFileSync(join(repo, 'ş.txt'), 'new\n');
  assert.deepEqual((await observe(repo, legacy, [], 'added')).files, [{ path: 'ş.txt', status: '?' }]);
});

test('observe unquotes legacy dirty paths without splitting astral characters (core.quotePath=false)', async (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'sd-observe-astral-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'core.quotePath', 'false');
  writeFileSync(join(repo, 'base.txt'), 'base\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'start');
  // The tab forces quoting; with quotePath=false the emoji stays literal inside the quotes.
  writeFileSync(join(repo, '😀\tx.txt'), 'pre-existing\n');
  const legacy = { head: git(repo, 'rev-parse', 'HEAD'), dirty: [git(repo, 'status', '--porcelain').slice(3)], ts: Date.now() };
  assert.equal(legacy.dirty[0], '"😀\\tx.txt"');
  assert.deepEqual((await observe(repo, legacy, [], 'no code changes')).files, []);
});

test('observe does not report a reverted pre-existing edit as a deletion', async (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'sd-observe-revert-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'tracked.txt'), 'base\n');
  git(repo, 'add', 'tracked.txt');
  git(repo, 'commit', '-q', '-m', 'start');
  writeFileSync(join(repo, 'tracked.txt'), 'pre-existing\n');
  writeFileSync(join(repo, 'old-untracked.txt'), 'pre-existing\n');
  const cp = await checkpoint(repo);

  git(repo, 'checkout', '--', 'tracked.txt');
  unlinkSync(join(repo, 'old-untracked.txt'));
  const obs = await observe(repo, cp, [], 'reverted');
  assert.deepEqual(
    obs.files.map((f) => `${f.status} ${f.path}`).sort(),
    ['D old-untracked.txt', 'M tracked.txt'],
    'the reverted file still exists (M); only the removed one is D',
  );
});

test('a verdict ticks the checklist lines of the task it checked', () => {
  const desc = 'Goal: login\n\n- [ ] Form shows **email** and password\n- [ ] Wrong password shows an error.\n  - [ ] Session survives reload\nNotes: - [ ] not a criterion? yes it is not, no leading dash';
  // by text (markdown and trailing punctuation ignored), one criterion not met
  const byText = tickCriteria(desc, [
    { item: 'Wrong password shows an error', ok: true },
    { item: 'form shows email and password', ok: true },
    { item: 'Session survives reload', ok: false },
  ], false);
  assert.match(byText, /^- \[x\] Form shows \*\*email\*\* and password$/m);
  assert.match(byText, /^- \[x\] Wrong password shows an error\.$/m);
  assert.match(byText, /^  - \[ \] Session survives reload$/m, 'indentation kept, unmet stays open');
  assert.match(byText, /^Notes: - \[ \] not a criterion/m, 'prose is not touched');

  // reworded by the auditor: same count, so by position
  const byOrder = tickCriteria(desc, [{ item: 'a', ok: true }, { item: 'b', ok: false }, { item: 'c', ok: true }], false);
  assert.deepEqual(byOrder.match(/\[[ x]\](?= \S)/g)?.slice(0, 3), ['[x]', '[ ]', '[x]']);

  // mixed text and position: the unmatched result must apply to the remaining checklist line
  const mixed = tickCriteria('Acceptance:\n- [ ] First criterion\n- [ ] Second criterion', [
    { item: 'Second criterion', ok: true },
    { item: 'First criterion (reworded)', ok: false },
  ], false);
  assert.match(mixed, /^- \[ \] First criterion$/m, 'the unmatched failed result keeps the first line open');
  assert.match(mixed, /^- \[x\] Second criterion$/m, 'the text-matched result ticks its own line');

  // a pass with no per-criterion list: the task was accepted as a whole
  assert.equal((tickCriteria(desc, [], true).match(/\[x\]/g) ?? []).length, 3);
  // a failure with no list changes nothing
  assert.equal(tickCriteria(desc, [], false), desc);
  // an explicitly unmet criterion stays open even on a pass
  assert.match(tickCriteria(desc, [{ item: 'Session survives reload', ok: false }], true), /^  - \[ \] Session survives reload$/m);
  assert.equal(tickCriteria('no checklist', [{ item: 'x', ok: true }], true), 'no checklist');
});
