import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const installer = join(root, 'scripts', 'install.sh');

const platform = (() => {
  if (process.platform === 'darwin' && process.arch === 'arm64') return { target: 'darwin', key: 'darwin_arm64' };
  if (process.platform === 'darwin' && process.arch === 'x64') return { target: 'darwin', key: 'darwin_x64' };
  if (process.platform === 'linux' && process.arch === 'x64') return { target: 'linux-x64', key: 'linux_x64' };
  if (process.platform === 'linux' && process.arch === 'arm64') return { target: 'linux-arm64', key: 'linux_arm64' };
  return null;
})();

test('installer preserves special characters in SELFDRIVE_HOME', (t) => {
  if (!platform) return t.skip('unsupported platform');
  const base = mkdtempSync(join(tmpdir(), 'sd-installer-cli-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const release = join(base, 'release');
  const stage = join(release, 'stage', 'selfdrive', 'scripts');
  mkdirSync(stage, { recursive: true });
  writeFileSync(join(stage, 'selfdrive-cli.sh'), readFileSync(join(installer, '..', 'selfdrive-cli.sh')));
  execFileSync('tar', ['-czf', join(release, 'bundle.tar.gz'), '-C', join(release, 'stage'), 'selfdrive']);
  const sha = createHash('sha256').update(readFileSync(join(release, 'bundle.tar.gz'))).digest('hex');
  const tk = platform.target.replace(/-/g, '_');
  writeFileSync(
    join(release, 'manifest.env'),
    `VERSION=1.0.0\nCOMMIT=abc123\nNODE_VERSION=24.0.0\nBUNDLE_${tk}_FILE=bundle.tar.gz\nBUNDLE_${tk}_SHA=${sha}\n`,
  );

  const install = (name: string) => {
    const home = join(base, name);
    const nodeBin = join(home, 'runtime', 'node-v24.0.0', 'bin');
    mkdirSync(nodeBin, { recursive: true });
    writeFileSync(join(nodeBin, 'node'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(nodeBin, 'node'), 0o755);
    const env = {
      ...process.env,
      HOME: base,
      SELFDRIVE_HOME: home,
      SELFDRIVE_FROM: `file://${release}`,
      SELFDRIVE_NO_SERVICE: '1',
    };
    execFileSync('sh', [installer], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 });
    const cli = readFileSync(join(home, 'bin', 'selfdrive'), 'utf8');
    return { home, line: cli.split('\n').find((l) => l.startsWith('ENV_FILE="${ENV_FILE:-')) ?? '' };
  };

  const control = install('plain-home');
  assert.equal(control.line, `ENV_FILE="\${ENV_FILE:-${control.home}/install.env}"`, 'control: a plain folder must generate the correct CLI');

  const target = install('home&data');
  assert.equal(target.line, `ENV_FILE="\${ENV_FILE:-${target.home}/install.env}"`, 'an ampersand in SELFDRIVE_HOME must survive CLI generation');
});
