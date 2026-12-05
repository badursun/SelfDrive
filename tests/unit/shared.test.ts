import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gitIdentity, normalizeRemote, sameRepo, saveLinks, scanBranches, syncHook } from '../../server/shared.ts';

const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();

test('remote URLs of the same repository normalise to one form', () => {
  const want = 'github.com/acme/app';
  for (const u of ['git@github.com:acme/app.git', 'https://github.com/acme/app', 'https://user@github.com/acme/app.git/', 'ssh://git@github.com/acme/app.git'])
    assert.equal(normalizeRemote(u), want);
  assert.equal(normalizeRemote(null), null);
});

// a bare "origin" and a clone, like two machines sharing a remote
const root = mkdtempSync(join(tmpdir(), 'sd-shared-'));
const origin = join(root, 'origin.git');
const a = join(root, 'a');
const b = join(root, 'b');
git(root, 'init', '-q', '--bare', '-b', 'main', origin);
git(root, 'clone', '-q', origin, a);
writeFileSync(join(a, 'f.txt'), '1');
git(a, 'add', '.');
git(a, 'commit', '-q', '-m', 'first');
git(a, 'push', '-q', 'origin', 'HEAD:main');
git(root, 'clone', '-q', origin, b);
const projA = { id: 'proj-a', path: a } as any;

test('the same repository is recognised on both sides', async () => {
  const ia = await gitIdentity(a);
  const ib = await gitIdentity(b);
  assert.ok(ia.root && ia.root === ib.root);
  assert.ok(sameRepo(ia, ib));
});

test('branch watcher: quiet first look, then new commits, merged, deleted', async () => {
  git(b, 'checkout', '-q', '-b', 'sd/laptop/topic');
  writeFileSync(join(b, 'g.txt'), '1');
  git(b, 'add', '.');
  git(b, 'commit', '-q', '-m', 'work 1');
  git(b, 'push', '-q', 'origin', 'sd/laptop/topic');
  assert.deepEqual(await scanBranches(projA), []); // first look only remembers
  writeFileSync(join(b, 'g.txt'), '2');
  git(b, 'commit', '-q', '-am', 'work 2');
  git(b, 'push', '-q', 'origin', 'sd/laptop/topic');
  const e1 = await scanBranches(projA);
  assert.equal(e1.length, 1);
  assert.equal(e1[0].type, 'commits');
  assert.equal((e1[0] as any).count, 1);
  // the main machine merges it
  git(a, 'fetch', '-q', 'origin');
  git(a, 'merge', '-q', '--no-ff', '-m', 'merge topic', 'origin/sd/laptop/topic');
  git(a, 'push', '-q', 'origin', 'HEAD:main');
  const e2 = await scanBranches(projA);
  assert.deepEqual(e2.map((e) => e.type), ['merged']);
  git(b, 'push', '-q', 'origin', '--delete', 'sd/laptop/topic');
  assert.deepEqual(await scanBranches(projA), []); // a merged branch going away is not news
});

test('the pre-push guard on a machine that is not the main one refuses main, allows its branches', () => {
  const projB = { id: 'proj-b', path: b } as any;
  saveLinks('proj-b', [{ id: 'l1', peerId: 'p', peerName: 'Mac', peerProjectId: 'x', peerProjectName: 'x', main: 'peer', remote: null, createdAt: 0 }]);
  assert.equal(syncHook(projB), 'installed');
  git(b, 'checkout', '-q', 'main');
  git(b, 'pull', '-q', 'origin', 'main');
  writeFileSync(join(b, 'h.txt'), '1');
  git(b, 'add', '.');
  git(b, 'commit', '-q', '-m', 'on main');
  assert.throws(() => git(b, 'push', '-q', 'origin', 'HEAD:main'));
  git(b, 'push', '-q', 'origin', 'HEAD:refs/heads/sd/laptop/ok');
  saveLinks('proj-b', []);
  assert.equal(syncHook(projB), 'removed');
});

test('branch prefix keeps Turkish machine names readable', async () => {
  const { saveNode } = await import('../../server/mesh.ts');
  const { branchPrefix } = await import('../../server/shared.ts');
  saveNode({ name: 'Masaüstü Çalışma İstasyonu' });
  assert.equal(branchPrefix(), 'sd/masaustu-calisma-istasyo/');
});

test('unlinking and relinking a project re-arms the pre-push guard', () => {
  const repo = mkdtempSync(join(tmpdir(), 'sd-shared-relink-'));
  mkdirSync(join(repo, '.git', 'hooks'), { recursive: true });
  const project = { id: 'proj-relink', path: repo } as any;
  const link = { id: 'l1', peerId: 'p', peerName: 'Mac', peerProjectId: 'x', peerProjectName: 'x', main: 'peer' as const, remote: null, createdAt: 0 };
  const hook = () => readFileSync(join(repo, '.git', 'hooks', 'pre-push'), 'utf8');

  saveLinks('proj-relink', [link]);
  assert.equal(syncHook(project), 'installed', 'setup: the guard is installed on link');
  assert.match(hook(), /# selfdrive:pre-push/);

  saveLinks('proj-relink', []);
  assert.equal(syncHook(project), 'removed', 'unlink deactivates the guard');

  saveLinks('proj-relink', [link]);
  assert.equal(syncHook(project), 'installed', 'relinking must re-arm the guard, not treat our stub as foreign');
  assert.match(hook(), /# selfdrive:pre-push/, 'the real guard is back after a relink');

  // Control: a hook SelfDrive never wrote is still left alone.
  const foreign = mkdtempSync(join(tmpdir(), 'sd-shared-foreign-'));
  mkdirSync(join(foreign, '.git', 'hooks'), { recursive: true });
  writeFileSync(join(foreign, '.git', 'hooks', 'pre-push'), '#!/bin/sh\necho mine\n');
  saveLinks('proj-foreign', [link]);
  assert.equal(syncHook({ id: 'proj-foreign', path: foreign } as any), 'foreign');
  assert.match(readFileSync(join(foreign, '.git', 'hooks', 'pre-push'), 'utf8'), /echo mine/);
});

test('a linked worktree installs the shared guard in the common hooks dir', () => {
  // In a worktree `.git` is a file; the hooks are the repository's common `<main>/.git/hooks`. The guard must
  // still exist there, or a non-main machine's worktree can push to main unguarded.
  const base = mkdtempSync(join(tmpdir(), 'sd-worktree-'));
  const main = join(base, 'main');
  const wt = join(base, 'wt');
  git(base, 'init', '-q', main);
  writeFileSync(join(main, 'f.txt'), 'x\n');
  git(main, 'add', '.');
  git(main, 'commit', '-qm', 'init');
  git(main, 'branch', 'side');
  git(main, 'worktree', 'add', '-q', wt, 'side');
  saveLinks('proj-worktree', [
    { id: 'link', peerId: 'p', peerName: 'P', peerProjectId: 'pp', peerProjectName: 'PP', main: 'peer', remote: 'https://example.invalid', createdAt: 0 } as any,
  ]);
  assert.equal(syncHook({ id: 'proj-worktree', path: wt } as any), 'installed');
  assert.match(readFileSync(join(main, '.git', 'hooks', 'pre-push'), 'utf8'), /selfdrive:pre-push/);
});
