import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const ORIGINAL_HOME = process.env.HOME;

test('a private SSH key without its .pub is recovered, not overwritten', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'sd-ssh-key-'));
  t.after(() => {
    if (ORIGINAL_HOME === undefined) delete process.env.HOME;
    else process.env.HOME = ORIGINAL_HOME;
    rmSync(home, { recursive: true, force: true });
  });
  process.env.HOME = home;
  process.env.SELFDRIVE_HOME = join(home, 'data');
  const ssh = join(home, '.ssh');
  mkdirSync(ssh, { recursive: true });
  const gen = spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'test', '-f', join(ssh, 'id_ed25519')], { encoding: 'utf8' });
  assert.equal(gen.status, 0, `setup: ssh-keygen failed: ${gen.stderr}`);
  const before = spawnSync('ssh-keygen', ['-y', '-f', join(ssh, 'id_ed25519')], { encoding: 'utf8' }).stdout.trim();
  rmSync(join(ssh, 'id_ed25519.pub'));

  const { createSshKey } = await import('../../server/gitClone.ts');
  const res = await createSshKey();
  assert.match(res.publicKey ?? '', /^ssh-ed25519 /, 'the public key must be recovered');
  assert.ok(existsSync(join(ssh, 'id_ed25519.pub')), 'the .pub file must be restored');
  const after = spawnSync('ssh-keygen', ['-y', '-f', join(ssh, 'id_ed25519')], { encoding: 'utf8' }).stdout.trim();
  assert.equal(after, before, 'the existing private key must not be replaced');
});
