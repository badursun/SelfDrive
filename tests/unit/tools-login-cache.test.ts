import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address();
      if (!addr || typeof addr === 'string') return reject(new Error('no ephemeral port'));
      s.close(() => resolve(addr.port));
    });
  });

test('a completed CLI login clears the cached logged-out inbox item', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'sd-login-cache-'));
  const originalHome = process.env.SELFDRIVE_HOME;
  process.env.SELFDRIVE_HOME = home;
  const binDir = join(home, 'tools', 'bin');
  mkdirSync(binDir, { recursive: true });
  const marker = join(home, 'logged-in');
  const fakeCli = join(binDir, 'claude');
  writeFileSync(
    fakeCli,
    `#!/bin/sh\ncase "$1 $2" in\n  "auth status") if [ -f "${marker}" ]; then echo '{"loggedIn":true}'; else echo '{"loggedIn":false}'; fi ;;\n  "auth login") : > "${marker}"; exit 0 ;;\n  *) echo 'claude 1.0.0' ;;\nesac\n`,
    { mode: 0o755 },
  );
  chmodSync(fakeCli, 0o755);

  const auth = await import('../../server/auth.ts');
  const setupCode = auth.setupCode();
  assert.ok(setupCode, 'setup code must exist before daemon start');

  const port = await freePort();
  const env = { ...process.env, SELFDRIVE_HOME: home, SELFDRIVE_PORT: String(port), PATH: `${binDir}:${process.env.PATH ?? ''}` };
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { cwd: process.cwd(), env, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn: () => Promise<boolean> | boolean, label: string) => {
    for (let i = 0; i < 120; i++) {
      if (await fn()) return;
      await wait(50);
    }
    throw new Error(`${label} did not become ready`);
  };
  let cookie = '';
  const api = (path: string, opts: RequestInit = {}) =>
    fetch(`${base}${path}`, {
      ...opts,
      headers: { 'content-type': 'application/json', 'x-selfdrive': '1', ...(cookie ? { cookie } : {}), ...(opts.headers ?? {}) },
    });

  t.after(() => {
    child.kill('SIGTERM');
    child.kill('SIGKILL');
    if (originalHome === undefined) delete process.env.SELFDRIVE_HOME;
    else process.env.SELFDRIVE_HOME = originalHome;
    rmSync(home, { recursive: true, force: true });
  });

  await waitFor(async () => {
    try {
      return (await fetch(`${base}/api/auth/status`)).ok;
    } catch {
      return false;
    }
  }, 'daemon');

  const setup = await fetch(`${base}/api/auth/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: setupCode, password: 'login-cache-pass' }),
  });
  assert.equal(setup.status, 200, 'setup must issue a session');
  cookie = setup.headers.get('set-cookie')?.split(';')[0] ?? '';
  assert.ok(cookie, 'setup must return a session cookie');

  const state = await api('/api/tools/login-state');
  assert.equal(state.status, 200, 'login-state must be readable');
  assert.equal((await state.json()).claude?.loggedIn, false, 'control: fake CLI starts logged out');

  const before = (await (await api('/api/inbox')).json()).items;
  assert.ok(
    before.some((x: { kind: string; title: string }) => x.kind === 'login' && /claude/i.test(x.title)),
    'control: a logged-out CLI appears in the inbox before login',
  );

  const login = await api('/api/tools/claude/login', { method: 'POST', body: JSON.stringify({ cols: 80, rows: 24 }) });
  assert.equal(login.status, 200, 'login terminal must start');
  await waitFor(() => existsSync(marker), 'fake login marker');
  await wait(500); // let the PTY exit event reach the daemon bus

  const after = (await (await api('/api/inbox')).json()).items;
  assert.ok(
    !after.some((x: { kind: string; title: string }) => x.kind === 'login' && /claude/i.test(x.title)),
    'FAIL: inbox must stop reporting claude as logged out after a successful login',
  );
});
