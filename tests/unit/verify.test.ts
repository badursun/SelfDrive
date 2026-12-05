import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { runChecks } from '../../server/verify.ts';

const cwd = mkdtempSync(join(tmpdir(), 'sd-verify-'));

test('runChecks executes a passing check with a shell available on this platform', async () => {
  const steps: number[] = [];
  const [ok] = await runChecks(cwd, ['exit 0'], (i) => steps.push(i));
  assert.deepEqual(steps, [0]);
  assert.equal(ok.code, 0);
  assert.equal(ok.ok, true);
});

test('runChecks reports a failing check with its real exit code', async () => {
  const [bad] = await runChecks(cwd, ['exit 7'], () => {});
  assert.equal(bad.code, 7);
  assert.equal(bad.ok, false);
});

test('runChecks force-kills a check that ignores SIGTERM after the timeout', async () => {
  const realTimeout = globalThis.setTimeout;
  const waitReal = (ms: number) => new Promise((resolve) => realTimeout(resolve, ms));
  const dir = mkdtempSync(join(tmpdir(), 'sd-verify-timeout-'));
  const pidFile = join(dir, 'child.pid');
  writeFileSync(
    join(dir, 'ignore-term.mjs'),
    `import { writeFileSync } from 'node:fs';
writeFileSync(process.argv[2], String(process.pid));
process.on('SIGTERM', () => {});
setInterval(() => {}, 1000);
`,
  );
  let settled = false;
  let pid: number | null = null;
  mock.timers.enable({ apis: ['setTimeout'] });
  const pending = runChecks(dir, [`node ${join(dir, 'ignore-term.mjs')} ${pidFile}`], () => {}).then((r) => {
    settled = true;
    return r;
  });

  try {
    for (let i = 0; i < 100 && !existsSync(pidFile); i++) await waitReal(20);
    assert.ok(existsSync(pidFile), 'test child did not start');
    mock.timers.tick(20 * 60_000);
    mock.timers.tick(6_000);
    await waitReal(300);
    assert.equal(settled, true, 'done check did not settle after timeout + SIGKILL grace');
  } finally {
    if (existsSync(pidFile)) {
      pid = Number(readFileSync(pidFile, 'utf8'));
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
    await pending.catch(() => {});
    mock.timers.reset();
    rmSync(dir, { recursive: true, force: true });
  }
});
