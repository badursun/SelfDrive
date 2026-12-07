import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'sd-http-trigger-'));
const env = { ...process.env, SELFDRIVE_HOME: home, SELFDRIVE_PORT: '', SELFDRIVE_OUTBOX_MS: '3600000' };
process.env.SELFDRIVE_HOME = home;

const db = await import('../../server/db.ts');
const auth = await import('../../server/auth.ts');
const project = db.projects.create('http trigger guard', join(home, 'project'), {} as any);
const setupCode = auth.setupCode()!;
assert.ok(setupCode, 'setup code must exist before daemon start');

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

test('HTTP trigger creation applies the same regex guard as the MCP tool', async () => {
  const port = await freePort();
  env.SELFDRIVE_PORT = String(port);
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { cwd: process.cwd(), env, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn: () => Promise<boolean> | boolean) => {
    for (let i = 0; i < 100; i++) {
      if (await fn()) return true;
      await wait(50);
    }
    return false;
  };
  try {
    assert.equal(await waitFor(async () => {
      try {
        return (await fetch(`${base}/api/auth/status`)).ok;
      } catch {
        return false;
      }
    }), true, 'daemon did not start');

    const setup = await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: setupCode, password: 'http-trigger-pass' }),
    });
    assert.equal(setup.status, 200, 'setup must issue a session');
    const cookie = setup.headers.get('set-cookie')?.split(';')[0] ?? '';

    const post = (match: string) =>
      fetch(`${base}/api/projects/${project.id}/triggers`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-selfdrive': '1', cookie },
        body: JSON.stringify({ event: 'developer_turn_end', match, target: 'developer', message: 'reminder' }),
      });

    const safe = await post('^developer');
    assert.equal(safe.status, 200, 'control: a safe regex is accepted');

    const dangerous = await post('(a+)+$');
    const body = await dangerous.text();
    assert.equal(dangerous.status, 400, `a dangerous regex must be refused (status ${dangerous.status}, body ${body})`);
    assert.match(body, /nested repetition|repetition/i, 'the HTTP error must match the MCP guard');
    assert.equal(db.triggers.list(project.id).some((t) => t.match === '(a+)+$'), false, 'the dangerous regex must not be stored');

    const emptyMessage = await fetch(`${base}/api/projects/${project.id}/triggers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-selfdrive': '1', cookie },
      body: JSON.stringify({ event: 'developer_turn_end', target: 'developer', message: '' }),
    });
    const emptyBody = await emptyMessage.text();
    assert.equal(emptyMessage.status, 400, `an empty message must be refused like the MCP tool (status ${emptyMessage.status}, body ${emptyBody})`);
    assert.equal(db.triggers.list(project.id).some((t) => t.message === ''), false, 'an empty message must not be stored');
  } finally {
    child.kill('SIGTERM');
    await Promise.race([new Promise((r) => child.once('exit', r)), wait(2000)]);
    if (child.exitCode === null) child.kill('SIGKILL');
    rmSync(home, { recursive: true, force: true });
  }
});
