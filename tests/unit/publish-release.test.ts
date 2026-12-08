import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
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

test('release notes use the exact version heading, not a version prefix', (t) => {
  const caseRoot = mkdtempSync(join(tmpdir(), 'sd-publish-notes-'));
  t.after(() => rmSync(caseRoot, { recursive: true, force: true }));
  const caseBin = join(caseRoot, 'bin');
  mkdirSync(caseBin, { recursive: true });
  const caseLog = join(caseRoot, 'gh.log');
  writeFileSync(
    join(caseBin, 'gh'),
    '#!/bin/sh\n: > "$GH_FAKE_LOG"\nfor arg in "$@"; do printf "%s\\n" "$arg" >> "$GH_FAKE_LOG"; done\n',
    { mode: 0o755 },
  );
  chmodSync(join(caseBin, 'gh'), 0o755);

  const caseScripts = join(caseRoot, 'scripts');
  mkdirSync(caseScripts, { recursive: true });
  copyFileSync(join(root, 'scripts/publish-release.mjs'), join(caseScripts, 'publish-release.mjs'));
  writeFileSync(join(caseRoot, 'CHANGELOG.md'), '# Changelog\n\n## 0.2.10\nNOTES FOR 0.2.10\n\n## 0.2.1\nNOTES FOR 0.2.1\n');
  execFileSync('git', ['init', '-q'], { cwd: caseRoot });
  execFileSync('git', ['-c', 'user.email=proof@example.test', '-c', 'user.name=Proof', 'commit', '-q', '--allow-empty', '-m', 'fixture'], { cwd: caseRoot });

  const caseEnv = { ...process.env, PATH: `${caseBin}:${process.env.PATH ?? ''}`, GH_FAKE_LOG: caseLog, TMPDIR: caseRoot };
  const caseRelease = join(caseRoot, 'release', 'fixture');
  const notesOf = (version: string) => {
    fixture(caseRelease, version);
    writeFileSync(caseLog, '');
    execFileSync(process.execPath, ['scripts/publish-release.mjs'], { cwd: caseRoot, env: caseEnv, encoding: 'utf8', timeout: 30_000 });
    const args = readFileSync(caseLog, 'utf8').trim().split('\n');
    return readFileSync(args[args.indexOf('--notes-file') + 1], 'utf8').trim();
  };

  assert.equal(notesOf('0.2.10'), 'NOTES FOR 0.2.10', 'control: an exact section still contributes its own notes');
  assert.equal(notesOf('0.2.1'), 'NOTES FOR 0.2.1', 'a version prefix must not publish another release’s notes');
});
