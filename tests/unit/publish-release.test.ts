import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const temp = mkdtempSync(join(tmpdir(), 'sd-publish-release-'));
const fakeBin = join(temp, 'bin');
mkdirSync(fakeBin, { recursive: true });
const ghLog = join(temp, 'gh.log');
writeFileSync(
  join(fakeBin, 'gh'),
  '#!/bin/sh\n: > "$GH_FAKE_LOG"\nfor arg in "$@"; do printf "%s\\n" "$arg" >> "$GH_FAKE_LOG"; done\n',
  { mode: 0o755 },
);
chmodSync(join(fakeBin, 'gh'), 0o755);

const releaseRoot = join(root, 'release');
const createdReleaseRoot = !existsSync(releaseRoot);
mkdirSync(releaseRoot, { recursive: true });
const stamp = `sd-publish-version-order-${process.pid}`;
const newestDir = join(releaseRoot, `${stamp}-newest`);
const oldestDir = join(releaseRoot, `${stamp}-oldest`);

const env = {
  ...process.env,
  PATH: `${fakeBin}:${process.env.PATH ?? ''}`,
  GH_FAKE_LOG: ghLog,
  TMPDIR: temp,
};
const fixture = (dir: string, version: string) => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ name: 'selfdrive', version, commit: 'HEAD', builtAt: 1, node: {}, bundles: {} }));
  writeFileSync(join(dir, 'manifest.env'), `VERSION=${version}\nCOMMIT=HEAD\n`);
  writeFileSync(join(dir, 'install.sh'), '#!/bin/sh\n');
  writeFileSync(join(dir, 'SHA256SUMS'), '');
};
const touch = (dir: string, ms: number) => utimesSync(dir, new Date(ms), new Date(ms));
const publish = () => {
  writeFileSync(ghLog, '');
  execFileSync(process.execPath, ['scripts/publish-release.mjs'], { cwd: root, env, encoding: 'utf8', timeout: 30_000 });
  const args = readFileSync(ghLog, 'utf8').trim().split('\n');
  assert.equal(args[0], 'release');
  assert.equal(args[1], 'create');
  return args[2];
};

test('publish selects the newest version even when an older release directory is touched later', (t) => {
  t.after(() => {
    rmSync(newestDir, { recursive: true, force: true });
    rmSync(oldestDir, { recursive: true, force: true });
    if (createdReleaseRoot) rmSync(releaseRoot, { recursive: true, force: true });
    rmSync(temp, { recursive: true, force: true });
  });
  fixture(newestDir, '9.9.10');
  fixture(oldestDir, '9.9.9');

  const base = Date.parse('2030-01-01T00:00:00Z');
  touch(oldestDir, base);
  touch(newestDir, base + 1000);
  assert.equal(publish(), 'v9.9.10', 'control: normal mtime order publishes the newest version');

  const reversed = Date.parse('2030-01-02T00:00:00Z');
  touch(newestDir, reversed);
  touch(oldestDir, reversed + 1000);
  assert.equal(publish(), 'v9.9.10', 'version order must win over a later mtime on an older release');
});
