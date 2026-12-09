import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('an already-current commit is a no-op update, with no restart plan left behind', () => {
  const projectRoot = process.cwd();
  const scratch = mkdtempSync(join(tmpdir(), 'sd-same-commit-test-'));
  const home = join(scratch, 'home');
  const src = join(scratch, 'src');
  mkdirSync(home, { recursive: true });
  mkdirSync(src, { recursive: true });
  cpSync(join(projectRoot, 'server'), join(src, 'server'), { recursive: true });
  cpSync(join(projectRoot, 'i18n'), join(src, 'i18n'), { recursive: true });
  cpSync(join(projectRoot, 'package.json'), join(src, 'package.json'));
  symlinkSync(join(projectRoot, 'node_modules'), join(src, 'node_modules'), 'dir');
  writeFileSync(join(src, 'RELEASE'), '0.2.9 abc123def4\n');
  mkdirSync(join(home, 'app', 'current'), { recursive: true });
  writeFileSync(join(home, 'install.env'), `SD_HOME=${home}\n`);

  const script = join(scratch, 'proof.mjs');
  const importRoot = JSON.stringify(src);
  writeFileSync(
    script,
    `import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const src = ${importRoot};
const home = ${JSON.stringify(home)};
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4399';

const { build } = await import(join(src, 'server/selfUpdate.ts'));
const current = build();
assert.equal(current.installed, true, 'fixture must be an installed build');
const { applySelfUpdate, setLatestForTest } = await import(join(src, 'server/releaseCheck.ts'));
const { updateState, hasRestartPlan } = await import(join(src, 'server/safeRestart.ts'));
const restored = () => updateState().phase === 'idle' && !hasRestartPlan();
const manifest = (commit) =>
  \`VERSION=99.0.0\\nCOMMIT=\${commit}\\nNODE_VERSION=\${process.version.slice(1)}\\n\${['darwin', 'linux_x64', 'linux_arm64'].map((p) => \`BUNDLE_\${p}_FILE=bundle.tar.gz\\nBUNDLE_\${p}_SHA=\${'a'.repeat(64)}\\n\`).join('')}\`;

setLatestForTest({ version: '99.0.0', commit: 'different123', notes: '', url: '' });
let fetches = 0;
globalThis.fetch = async (url) => {
  if (++fetches === 1) return { ok: true, status: 200, text: async () => manifest('different123') };
  assert.match(String(url), /bundle\\.tar\\.gz$/);
  return { ok: false, status: 500, text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) };
};
await assert.rejects(applySelfUpdate(), /HTTP 500/);
assert.ok(restored(), 'failed download restores restart state');

setLatestForTest({ version: '99.0.0', commit: current.commit, notes: '', url: '' });
globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => manifest(current.commit) });
await applySelfUpdate();
assert.ok(restored(), 'already-current commit leaves no restart plan');
assert.equal(existsSync(join(home, 'restart-plan.json')), false);
console.log('PASS: same-commit update is a no-op');
`,
  );

  const result = spawnSync(process.execPath, ['--import', 'tsx', script], { cwd: projectRoot, encoding: 'utf8' });
  assert.equal(result.status, 0, `same-commit update proof failed: ${result.stderr}`);
  assert.match(result.stdout, /PASS: same-commit update is a no-op/);
});
