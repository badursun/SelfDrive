import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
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
