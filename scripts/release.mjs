#!/usr/bin/env node
/**
 * Build SelfDrive release bundles: `pnpm release`.
 *
 * - Only committed code (git archive HEAD); the tree must be clean unless --dirty is given.
 * - One bundle per target with production dependencies already installed, so the target machine needs
 *   neither a compiler nor npm access:
 *     darwin       one bundle for both Mac architectures (node-pty ships both prebuilds; esbuild for both CPUs)
 *     linux-x64    built in Docker (node:<same version>-bookworm, glibc)
 *     linux-arm64  built in Docker (emulated)
 * - manifest.json pins the bundles' sha256 and the official Node.js archives' sha256 (from nodejs.org at release
 *   time), so the installer verifies both before running anything.
 * Output: release/<version>-<commit>/ (gitignored). Upload those files to a GitHub release, or let a paired
 * SelfDrive hand them out ("Yeni makineye kur").
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const only = args.find((a) => a.startsWith('--targets='))?.split('=')[1]?.split(',');
const TARGETS = (only ?? ['darwin', 'linux-x64', 'linux-arm64']).filter(Boolean);
const NODE = process.version.slice(1); // build with the same Node the bundles will run on
const PNPM = '11.19.0';

const sh = (cmd, argv, opts = {}) => execFileSync(cmd, argv, { stdio: 'inherit', ...opts });
const out = (cmd, argv, opts = {}) => execFileSync(cmd, argv, { encoding: 'utf8', ...opts }).trim();
const sha256 = (f) =>
  new Promise((ok, fail) => {
    const h = createHash('sha256');
    createReadStream(f).on('data', (d) => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', fail);
  });
const step = (t) => console.log(`\n▸ ${t}`);

if (!args.includes('--dirty') && out('git', ['-C', ROOT, 'status', '--porcelain'])) {
  console.error('Working tree has changes; commit first (or pass --dirty to build HEAD anyway).');
  process.exit(1);
}
const revision = out('git', ['-C', ROOT, 'rev-parse', 'HEAD']);
const commit = out('git', ['-C', ROOT, 'rev-parse', '--short=10', revision]);
const stage = mkdtempSync(join(tmpdir(), 'selfdrive-release-'));
process.once('exit', () => rmSync(stage, { recursive: true, force: true }));
const src = join(stage, 'src');
mkdirSync(src);

step(`source of ${commit}`);
const archive = join(stage, 'source.tar');
sh('git', ['-C', ROOT, 'archive', '--output', archive, revision]);
sh('tar', ['-xf', archive, '-C', src]);
rmSync(archive);
const pkg = JSON.parse(readFileSync(join(src, 'package.json'), 'utf8'));
const name = `${pkg.version}-${commit}`;
const releaseRoot = join(ROOT, 'release');
const dest = join(releaseRoot, name);
if (existsSync(dest)) throw new Error(`release/${name} already exists; move it aside before rebuilding`);
mkdirSync(releaseRoot, { recursive: true });
// Stage on the destination filesystem so the final rename exposes the complete set at once.
const pending = mkdtempSync(join(releaseRoot, '.building-'));
process.once('exit', () => rmSync(pending, { recursive: true, force: true }));
const output = join(pending, name);
mkdirSync(output);

step('web UI');
// Resolve build dependencies from the archived lockfile, not the live checkout.
sh('pnpm', ['install', '--frozen-lockfile', '--prod=false'], { cwd: src, env: { ...process.env, CI: 'true' } });
sh('pnpm', ['exec', 'vite', 'build', '--config', 'web/vite.config.ts'], { cwd: src });
rmSync(join(src, 'node_modules'), { recursive: true, force: true });
// what the bundle does not need at run time
for (const p of ['tests', 'menubar', 'docs/help/img', '.github']) rmSync(join(stage, 'src', p), { recursive: true, force: true });
writeFileSync(join(stage, 'src', 'RELEASE'), `${pkg.version} ${commit}\n`);

const bundles = {};
for (const target of TARGETS) {
  step(`dependencies for ${target}`);
  const dir = join(stage, target, 'selfdrive');
  rmSync(join(stage, target), { recursive: true, force: true });
  cpSync(join(stage, 'src'), dir, { recursive: true });
  const install = ['install', '--prod', '--frozen-lockfile', '--config.confirmModulesPurge=false'];
  if (target === 'darwin') {
    // both Mac CPUs: node-pty carries both prebuilds; esbuild (tsx) needs both platform packages
    sh('npx', ['-y', `pnpm@${PNPM}`, ...install, '--os=darwin', '--cpu=arm64', '--cpu=x64'], { cwd: dir, env: { ...process.env, CI: 'true' } });
  } else {
    const platform = target === 'linux-x64' ? 'linux/amd64' : 'linux/arm64';
    // Match the owner of the bind mount; keep package caches in the disposable container.
    sh('docker', [
      'run', '--rm', '--platform', platform, '--user', `${process.getuid()}:${process.getgid()}`,
      '-e', 'CI=true', '-e', 'HOME=/tmp', '-v', `${dir}:/app`, '-w', '/app', `node:${NODE}-bookworm`,
      'sh', '-c', `npx -y pnpm@${PNPM} ${install.join(' ')} --store-dir=/tmp/pnpm-store && test -f node_modules/node-pty/build/Release/pty.node`,
    ]);
  }
  const file = `selfdrive-${pkg.version}-${target}.tar.gz`;
  sh('tar', ['--no-xattrs', '-czf', join(output, file), '-C', join(stage, target), 'selfdrive'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
  bundles[target] = { file, sha256: await sha256(join(output, file)), size: statSync(join(output, file)).size };
  console.log(`  ${file}  ${(bundles[target].size / 1e6).toFixed(1)} MB`);
}

step(`Node.js v${NODE} checksums`);
const sums = await (await fetch(`https://nodejs.org/dist/v${NODE}/SHASUMS256.txt`)).text();
const NODE_FILES = {
  'darwin-arm64': `node-v${NODE}-darwin-arm64.tar.gz`,
  'darwin-x64': `node-v${NODE}-darwin-x64.tar.gz`,
  // .tar.gz everywhere: xz is not on every server
  'linux-x64': `node-v${NODE}-linux-x64.tar.gz`,
  'linux-arm64': `node-v${NODE}-linux-arm64.tar.gz`,
};
const nodeFiles = {};
for (const [k, file] of Object.entries(NODE_FILES)) {
  const line = sums.split('\n').find((l) => l.endsWith(`  ${file}`));
  if (!line) throw new Error(`no checksum for ${file}`);
  nodeFiles[k] = { file, url: `https://nodejs.org/dist/v${NODE}/${file}`, sha256: line.split(/\s+/)[0] };
}

const manifest = { name: 'selfdrive', version: pkg.version, commit, builtAt: Date.now(), node: { version: NODE, files: nodeFiles }, bundles };
writeFileSync(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2));
// the same as KEY=value lines: the installer reads them with grep (no jq/python on a fresh machine); never sourced
const env = [`VERSION=${pkg.version}`, `COMMIT=${commit}`, `NODE_VERSION=${NODE}`];
for (const [k, v] of Object.entries(nodeFiles)) {
  const K = k.replace(/-/g, '_');
  env.push(`NODE_${K}_FILE=${v.file}`, `NODE_${K}_URL=${v.url}`, `NODE_${K}_SHA=${v.sha256}`);
}
for (const [k, v] of Object.entries(bundles)) {
  const K = k.replace(/-/g, '_');
  env.push(`BUNDLE_${K}_FILE=${v.file}`, `BUNDLE_${K}_SHA=${v.sha256}`);
}
writeFileSync(join(output, 'manifest.env'), env.join('\n') + '\n');
copyFileSync(join(src, 'scripts', 'install.sh'), join(output, 'install.sh'));
writeFileSync(
  join(output, 'SHA256SUMS'),
  (await Promise.all(['manifest.json', 'manifest.env', 'install.sh', ...Object.values(bundles).map((b) => b.file)].map(async (f) => `${await sha256(join(output, f))}  ${f}`))).join('\n') + '\n',
);
renameSync(output, dest);
console.log(`\n✓ release/${name}: ${Object.keys(bundles).join(', ')}`);
