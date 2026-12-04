import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// a throw-away home: keys and ~/.ssh/config are written there, never in the real one
process.env.HOME = mkdtempSync(join(tmpdir(), 'sd-git-home-'));
const { githubRepo, repoKey } = await import('../../server/gitClone.ts');
const { normalizeRemote } = await import('../../server/shared.ts');

test('GitHub URLs in every common form are recognised; others are not', () => {
  for (const u of ['git@github.com:acme/app.git', 'https://github.com/acme/app', 'https://x@github.com/acme/app.git/', 'ssh://git@github.com/acme/app'])
    assert.deepEqual(githubRepo(u), { owner: 'acme', repo: 'app' });
  assert.equal(githubRepo('git@gitlab.com:acme/app.git'), null);
  assert.equal(githubRepo('https://github.com/acme'), null);
});

test('the cloning machine gets its own key and an ssh alias for that one repository', async () => {
  const a = await repoKey('git@github.com:acme/app.git');
  assert.equal(a.repo, 'acme/app');
  assert.match(a.publicKey, /^ssh-ed25519 \S+ selfdrive@/);
  assert.equal(a.cloneUrl, 'git@sd-github-acme-app:acme/app.git');
  const cfg = readFileSync(join(process.env.HOME!, '.ssh', 'config'), 'utf8');
  assert.match(cfg, /Host sd-github-acme-app\n {2}HostName github.com\n {2}User git\n {2}IdentityFile .*sd_github_acme_app\n {2}IdentitiesOnly yes/);
  // asked again: same key, no second block
  const b = await repoKey('https://github.com/acme/app');
  assert.equal(b.publicKey, a.publicKey);
  assert.equal(readFileSync(join(process.env.HOME!, '.ssh', 'config'), 'utf8').split('Host sd-github-acme-app').length, 2);
  // another repository: another key (GitHub allows a deploy key on one repository only)
  const c = await repoKey('git@github.com:acme/other.git');
  assert.notEqual(c.publicKey, a.publicKey);
});

test('the alias still counts as github.com when matching shared projects', () => {
  assert.equal(normalizeRemote('git@sd-github-acme-app:acme/app.git'), 'github.com/acme/app');
  assert.equal(normalizeRemote('git@github.com:acme/app.git'), 'github.com/acme/app');
});
