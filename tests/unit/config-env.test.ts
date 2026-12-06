import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const port = 4391;

const run = (env: NodeJS.ProcessEnv, code: string) => {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], {
    cwd: root,
    encoding: 'utf8',
    timeout: 10_000,
    env,
  });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
};

test('an empty SELFDRIVE_HOME from daemon.json falls back to the default data directory', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'sd-config-home-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));

  // A daemon launched without SELFDRIVE_HOME writes it as an empty string for the menu bar's restart.
  const writer = `
delete process.env.SELFDRIVE_HOME;
process.env.HOME = ${JSON.stringify(home)};
process.env.SELFDRIVE_PORT = ${JSON.stringify(String(port))};
const { writeLocalFiles } = await import('./server/localApi.ts');
writeLocalFiles(${port});
const { readFileSync } = await import('node:fs');
const { homedir } = await import('node:os');
const { join } = await import('node:path');
process.stdout.write(readFileSync(join(homedir(), '.selfdrive', 'daemon.json'), 'utf8'));
`;
  const made = run({ ...process.env, HOME: home }, writer);
  assert.equal(made.code, 0, `setup: writing daemon.json failed: ${made.err}`);
  const info = JSON.parse(made.out);
  assert.equal(info.env.SELFDRIVE_HOME, '', 'setup: the restart metadata records an empty home');

  const configCode = "const { DATA_DIR } = await import('./server/config.ts'); process.stdout.write(DATA_DIR);";
  const control = run({ ...process.env, ...info.env, SELFDRIVE_HOME: join(home, '.selfdrive') }, configCode);
  assert.equal(control.code, 0, `control failed: ${control.err}`);
  assert.equal(control.out, join(home, '.selfdrive'), 'control: an explicit data directory is honoured');

  const target = run({ ...process.env, ...info.env }, configCode);
  assert.equal(target.code, 0, `restart with empty SELFDRIVE_HOME failed: ${target.err}`);
  assert.equal(target.out, join(home, '.selfdrive'), 'an empty home must use the default data directory, not mkdir("")');
});
