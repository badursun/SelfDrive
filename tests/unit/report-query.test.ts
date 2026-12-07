import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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

test('report query keeps an explicit since=0 window', async () => {
  const home = mkdtempSync(join(tmpdir(), 'sd-report-query-'));
  const port = await freePort();
  const password = 'report-query-pass';
  const env = { ...process.env, SELFDRIVE_HOME: home, SELFDRIVE_PORT: String(port), SELFDRIVE_OUTBOX_MS: '3600000' };
  process.env.SELFDRIVE_HOME = home;

  const db = await import('../../server/db.ts');
  const auth = await import('../../server/auth.ts');
  auth.setPassword(password);

  const project = db.projects.create('report query', join(home, 'project'), {});
  const task = db.tasks.create(project.id, { title: 'old task' }, 'user');
  const old = Date.now() - 3 * 86400_000;
  const updater = new DatabaseSync(join(home, 'selfdrive.db'));
  updater.prepare('UPDATE tasks SET created_at = ? WHERE id = ?').run(old, task.id);
  updater.close();

  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: process.cwd(),
    env,
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const stop = async () => {
    child.kill('SIGTERM');
    await sleep(100);
    if (child.exitCode === null) child.kill('SIGKILL');
    await sleep(100);
    rmSync(home, { recursive: true, force: true });
  };

  try {
    let ready = false;
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(`${base}/api/auth/status`)).ok) {
          ready = true;
          break;
        }
      } catch {}
      await sleep(50);
    }
    assert.equal(ready, true, 'daemon did not start');

    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    if (login.status !== 200) throw new Error(`login failed: ${await login.text()}`);
    const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
    assert.ok(cookie, 'login must issue a session cookie');

    const report = async (since: number) => {
      const res = await fetch(`${base}/api/projects/${project.id}/report?since=${since}`, {
        headers: { cookie, 'x-selfdrive': '1' },
      });
      if (res.status !== 200) throw new Error(`report failed: ${await res.text()}`);
      return res.json();
    };

    const control = await report(1);
    assert.equal(control.since, 1, 'control: a nonzero query window is preserved');
    assert.equal(control.created, 1, 'control: the old creation event is visible');

    const target = await report(0);
    assert.equal(target.since, 0, 'explicit since=0 must not become the default 12h window');
    assert.equal(target.created, 1, 'explicit since=0 must include the old creation event');
  } finally {
    await stop();
  }
});
