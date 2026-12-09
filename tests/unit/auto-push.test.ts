import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { autoPushProject, SECRET_FILE } from '../../server/autoPush.ts';
import type { Project } from '../../server/types.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-autopush-'));
const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, env, encoding: 'utf8' }).trim();
// The process itself must not read the developer's git config either (signing, hooks…).
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
process.env.GIT_CONFIG_NOSYSTEM = '1';
Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' });

function setup(name: string) {
  const remote = join(root, `${name}.git`);
  const work = join(root, name);
  git(root, 'init', '-q', '--bare', '-b', 'main', remote);
  git(root, 'clone', '-q', remote, work);
  writeFileSync(join(work, 'a.txt'), '0');
  git(work, 'add', '.');
  git(work, 'commit', '-qm', 'c0');
  git(work, 'push', '-q', '-u', 'origin', 'main');
  const commit = (file = 'a.txt', text = String(Math.random())) => {
    writeFileSync(join(work, file), text);
    git(work, 'add', file);
    git(work, 'commit', '-qm', file);
  };
  const project = { id: name, name, path: work, settings: { autoPush: { enabled: true, every: 3 } } } as unknown as Project;
  return { remote, work, commit, project };
}

test.after(() => rmSync(root, { recursive: true, force: true }));

test('pushes the branch once `every` commits are waiting, not before', async () => {
  const { remote, work, commit, project } = setup('basic');
  commit();
  commit();
  let r = await autoPushProject(project);
  assert.equal(r.text, null);
  assert.equal(r.ahead, 2);
  commit();
  r = await autoPushProject(project);
  assert.match(r.text!, /3 commit/);
  assert.equal(git(remote, 'rev-parse', 'main'), git(work, 'rev-parse', 'HEAD'));
});

test('never pushes commits that add secret-looking files', async () => {
  const { remote, commit, project } = setup('secret');
  const before = git(remote, 'rev-parse', 'main');
  commit('a.txt');
  commit('.env', 'TOKEN=x');
  commit('a.txt');
  const r = await autoPushProject(project);
  assert.equal(r.level, 'alert');
  assert.match(r.text!, /\.env/);
  assert.equal(git(remote, 'rev-parse', 'main'), before, 'nothing reached the remote');
  // and it does not nag every minute for the same HEAD
  assert.equal((await autoPushProject(project)).text, null);
});

test('a secret added in an earlier waiting commit still blocks the push after removal', async () => {
  const { remote, work, commit, project } = setup('secret-history');
  const before = git(remote, 'rev-parse', 'main');
  commit('a.txt');
  commit('.env', 'TOKEN=x');
  rmSync(join(work, '.env'));
  git(work, 'add', '-A', '.env');
  git(work, 'commit', '-qm', 'remove .env');
  const r = await autoPushProject(project);
  assert.equal(r.level, 'alert');
  assert.match(r.text!, /\.env/);
  assert.equal(git(remote, 'rev-parse', 'main'), before, 'a secret in waiting history never reached the remote');
});

test('a rejected push (remote moved on) is reported, never forced or pulled', async () => {
  const { remote, work, commit, project } = setup('diverged');
  const other = join(root, 'other');
  git(root, 'clone', '-q', remote, other);
  writeFileSync(join(other, 'b.txt'), 'x');
  git(other, 'add', '.');
  git(other, 'commit', '-qm', 'other');
  git(other, 'push', '-q');
  const remoteHead = git(remote, 'rev-parse', 'main');
  commit();
  commit();
  commit();
  const local = git(work, 'rev-parse', 'HEAD');
  const r = await autoPushProject(project);
  assert.equal(r.level, 'alert');
  assert.match(r.text!, /gönderilemedi|failed/);
  assert.equal(git(remote, 'rev-parse', 'main'), remoteHead, 'remote untouched');
  assert.equal(git(work, 'rev-parse', 'HEAD'), local, 'local branch untouched (no pull/merge)');
});

test('a branch without an upstream is left alone', async () => {
  const { work, commit, project } = setup('noup');
  git(work, 'checkout', '-qb', 'local-only');
  commit();
  commit();
  commit();
  const r = await autoPushProject(project);
  assert.equal(r.text, null);
  assert.equal(r.branch, null);
});

test('secret file patterns', () => {
  for (const f of ['.env', 'app/.env.production', 'id_rsa', 'certs/server.pem', 'x/credentials.json', '.npmrc']) assert.ok(SECRET_FILE.test(f), f);
  for (const f of ['.env.example', 'src/env.ts', 'docs/keys.md', 'README.md', '.env.sample']) assert.ok(!SECRET_FILE.test(f), f);
});
