import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'sd-tools-login-size-'));
process.env.HOME = home;
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';
(globalThis as any).__ptyCalls = [];

const fakePty = `data:text/javascript,${encodeURIComponent(`
export function spawn(_cmd, _args, opts) {
  globalThis.__ptyCalls.push({ cols: opts.cols, rows: opts.rows });
  return { onData() { return this; }, onExit() { return this; }, write() {}, resize() {}, kill() {} };
}
`)}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'node-pty') return { url: fakePty, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const { startLogin } = await import('../../server/tools.ts');

test('sign-in terminal dimensions are bounded before PTY allocation', () => {
  const normal = startLogin('claude', '/bin/sh', 120, 34);
  assert.ok(normal, 'control: sign-in terminal was created');
  assert.deepEqual((globalThis as any).__ptyCalls.at(-1), { cols: 120, rows: 34 }, 'ordinary dimensions pass through unchanged');

  startLogin('codex', '/bin/sh', 1_000_000, 1_000_000);
  assert.deepEqual((globalThis as any).__ptyCalls.at(-1), { cols: 300, rows: 100 }, 'huge dimensions must be clamped like other terminals');

  startLogin('opencode', '/bin/sh', 1, 1);
  assert.deepEqual((globalThis as any).__ptyCalls.at(-1), { cols: 20, rows: 5 }, 'tiny dimensions must meet the terminal minimums');

  rmSync(home, { recursive: true, force: true });
});
