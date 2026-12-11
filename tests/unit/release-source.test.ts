import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// Real Git/archive/tar; stand-ins for the package manager, Docker, and upstream checksums.
test('a --dirty release takes its version, UI and installer from the same commit', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-release-source-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'repo');
  const bin = join(dir, 'bin');
  for (const path of ['scripts', 'web']) mkdirSync(join(repo, path), { recursive: true });
  mkdirSync(bin);
  copyFileSync(new URL('../../scripts/release.mjs', import.meta.url), join(repo, 'scripts/release.mjs'));
  const file = (name: string, value: string) => writeFileSync(join(repo, name), value);
  file('package.json', '{"version":"1.0.0"}');
  file('scripts/install.sh', 'committed installer');
  file('web/marker', 'committed UI');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'fixture');
  const commit = git('rev-parse', '--short=10', 'HEAD');
  file('package.json', '{"version":"2.0.0"}');
  file('scripts/install.sh', 'dirty installer');
  file('web/marker', 'dirty UI');

  writeFileSync(join(bin, 'pnpm'), `#!/bin/sh
case "$1" in
  install) mkdir -p node_modules; exit ;;
  exec) ;;
  *) exit 2 ;;
esac
out=web/dist
while [ "$#" -gt 0 ]; do
  if [ "$1" = --outDir ]; then shift; out=$1; fi
  shift
done
mkdir -p "$out"
cp web/marker "$out/index.html"
`, { mode: 0o755 });
  writeFileSync(join(bin, 'docker'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const shim = join(dir, 'upstream.mjs');
  writeFileSync(shim, `globalThis.fetch = async () => {
    if (process.env.SD_TEST_CHECKSUM_FAIL === '1') throw new Error('checksums unavailable');
    return new Response(['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64']
      .map(target => '0'.repeat(64) + '  node-' + process.version + '-' + target + '.tar.gz').join('\\n'));
  };`);
  const build = (fail = false) => execFileSync(process.execPath, ['--import', shim, 'scripts/release.mjs', '--dirty', '--targets=linux-x64'], {
    cwd: repo, env: { ...process.env, TMPDIR: dir, PATH: `${bin}:${process.env.PATH ?? ''}`, SD_TEST_CHECKSUM_FAIL: fail ? '1' : '0' },
    timeout: 30_000, stdio: 'pipe',
  });
  const artifact = join(repo, 'release', `1.0.0-${commit}`);
  assert.throws(() => build(true), /checksums unavailable/);
  assert.equal(existsSync(artifact), false, 'a late build failure must not publish a release directory');
  build();
  const manifest = JSON.parse(readFileSync(join(artifact, 'manifest.json'), 'utf8'));
  assert.equal(manifest.commit, commit);
  assert.equal(manifest.version, '1.0.0');
  assert.equal(readFileSync(join(artifact, 'install.sh'), 'utf8'), 'committed installer');
  const tarball = join(artifact, manifest.bundles['linux-x64'].file);
  assert.equal(execFileSync('tar', ['-xOzf', tarball, 'selfdrive/web/dist/index.html'], { encoding: 'utf8' }), 'committed UI');
  assert.doesNotMatch(execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' }), /node_modules\//);
  const sums = readFileSync(join(artifact, 'SHA256SUMS'), 'utf8');
  assert.match(sums, /  install\.sh\n/);
  assert.throws(() => build(), /already exists; move it aside before rebuilding/);
  assert.equal(readFileSync(join(artifact, 'SHA256SUMS'), 'utf8'), sums);
});
