import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// a throw-away home: keys and ~/.ssh/config are written there, never in the real one
process.env.HOME = mkdtempSync(join(tmpdir(), 'sd-git-home-'));
const { githubRepo, grant, grants, rememberGrant, repoKey, revokeGrants } = await import('../../server/gitClone.ts');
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

test('different repositories cannot collapse to the same SSH host alias', async () => {
  const a = await repoKey('git@github.com:acme-x/app.git');
  const b = await repoKey('git@github.com:acme/x-app.git');
  const aliasOf = (url: string) => url.match(/^git@([^:]+):/)?.[1] ?? '';
  const aliasA = aliasOf(a.cloneUrl);
  const aliasB = aliasOf(b.cloneUrl);

  assert.notEqual(aliasA, aliasB, 'colliding owner/repo names must get different aliases');
  const cfg = readFileSync(join(process.env.HOME!, '.ssh', 'config'), 'utf8');
  assert.match(cfg, new RegExp(`^Host ${aliasA}$`, 'm'));
  assert.match(cfg, new RegExp(`^Host ${aliasB}$`, 'm'));
});

test('one deploy key can be granted to two peers without losing either grant', async () => {
  const key = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISHARED test@host';
  const repo = 'acme/shared-grants';
  rememberGrant({ peerId: 'peer-a', repo, publicKey: key, title: 'A', at: 1 });
  rememberGrant({ peerId: 'peer-b', repo, publicKey: key, title: 'B', at: 2 });

  assert.equal(grants('peer-a').length, 1, 'the first peer must keep its grant');
  assert.equal(grants('peer-b').length, 1, 'the second peer must have a grant');

  // Revoking one peer must remove only that peer's grant: the GitHub key is still used by the other.
  const bin = mkdtempSync(join(tmpdir(), 'sd-git-fake-bin-'));
  const log = join(bin, 'gh.log');
  const gh = join(bin, 'gh');
  writeFileSync(gh, `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\nprintf '%s\\n' '[]'\n`, { mode: 0o755 });
  chmodSync(gh, 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}${path ? `:${path}` : ''}`;
  try {
    assert.deepEqual(await revokeGrants('peer-a'), [{ repo, ok: true }]);
  } finally {
    process.env.PATH = path ?? '';
    rmSync(bin, { recursive: true, force: true });
  }
  assert.equal(existsSync(log), false, 'the shared GitHub key must not be deleted while another peer has it');
  assert.equal(grants('peer-a').length, 0);
  assert.equal(grants('peer-b').length, 1, 'the other peer keeps its grant');
});

test('grant accepts an ECDSA public key that sshKey can advertise', async () => {
  const bin = mkdtempSync(join(tmpdir(), 'sd-git-ecdsa-bin-'));
  const log = join(bin, 'gh.log');
  const gh = join(bin, 'gh');
  writeFileSync(
    gh,
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nfor a in "$@"; do [ -f "$a" ] && cat "$a" >> '${log}'; done\nexit 0\n`,
    { mode: 0o755 },
  );
  chmodSync(gh, 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}${path ? `:${path}` : ''}`;
  try {
    const ed25519 = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAICONTROLtest@host';
    const ecdsa = 'ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBTEST';
    assert.equal((await grant('acme/keys', ed25519, 'control')).added, true, 'control: ed25519 still works');
    assert.equal((await grant('acme/keys', ecdsa, 'ecdsa')).added, true, 'an ECDSA key from the key list must be grantable');
    const calls = readFileSync(log, 'utf8');
    assert.equal(calls.split('\n').filter((l) => l.includes('deploy-key add')).length, 2);
    assert.match(calls, /ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTY/);
  } finally {
    process.env.PATH = path ?? '';
    rmSync(bin, { recursive: true, force: true });
  }
});
