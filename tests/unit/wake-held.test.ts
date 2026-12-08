import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// This test owns its daemon home; production modules must be imported after SELFDRIVE_HOME is set.
const home = mkdtempSync(join(tmpdir(), 'sd-wake-held-'));
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';
mkdirSync(home, { recursive: true });
writeFileSync(
  join(home, 'adapters.json'),
  JSON.stringify([{ id: 'sleep-adapter', name: 'Sleep', terminal: { command: 'sleep', args: ['30'] }, models: [] }]),
);

const db = await import('../../server/db.ts');
const auth = await import('../../server/auth.ts');
const setupCode = auth.setupCode();

const settings = () => ({
  heartbeatMin: 0,
  autopilot: false,
  fullAuto: false,
  maxAutoWakes: 0,
  agents: {
    manager: { adapter: 'sleep-adapter', model: null, effort: null, permission: 'auto' },
    developer: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
    auditor: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
  },
  instructions: { manager: '', developer: '', auditor: '' },
  auditor: false,
  doneChecks: [],
  skills: [],
  wipLimit: 1,
  phaseAdvance: 'ask' as const,
});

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
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn: () => Promise<boolean>) => {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return true;
    await sleep(50);
  }
  return false;
};

test('wake-ups wait through a pause while real user messages still arrive', async () => {
  const port = await freePort();
  const control = db.projects.create('control', join(home, 'control'), settings());
  const target = db.projects.create('target', join(home, 'target'), settings());
  const userMessage = db.projects.create('user-message', join(home, 'user-message'), settings());
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, SELFDRIVE_HOME: home, SELFDRIVE_PORT: String(port) },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;

  try {
    assert.ok(
      await waitFor(async () => {
        try {
          return (await fetch(`${base}/api/auth/status`)).ok;
        } catch {
          return false;
        }
      }),
      'daemon did not start',
    );

    const setup = await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: setupCode, password: 'wake-held-pass' }),
    });
    assert.equal(setup.status, 200, 'setup must issue a session');
    const cookie = setup.headers.get('set-cookie')?.split(';')[0] ?? '';
    const headers = { 'content-type': 'application/json', 'x-selfdrive': '1', cookie };

    const state = async (id: string) => (await fetch(`${base}/api/projects/${id}/state`, { headers }).then((r) => r.json())) as any;
    const starts = (data: any) => data.events.filter((e: any) => /manager: starting Sleep/.test(e.text)).length;
    const wake = (id: string) =>
      fetch(`${base}/api/projects/${id}/agents/manager/wake`, {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      });
    const hold = async (id: string) => {
      const res = await fetch(`${base}/api/projects/${id}/hold`, { method: 'POST', headers });
      assert.equal(res.status, 200, 'setup: hold must succeed');
      assert.ok((await state(id)).project.hold, 'setup: project is held');
    };

    const controlRes = await wake(control.id);
    assert.equal(controlRes.status, 200, 'control: wake works in a running project');
    assert.ok(await waitFor(async () => starts(await state(control.id)) > 0), 'control: wake starts the manager');

    await hold(userMessage.id);
    const userRes = await fetch(`${base}/api/projects/${userMessage.id}/agents/manager/message`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'real user words' }),
    });
    assert.equal(userRes.status, 200, 'a real user message is accepted while held');
    assert.ok(await waitFor(async () => starts(await state(userMessage.id)) > 0), 'a real user message is delivered while held');

    await hold(target.id);
    const before = await state(target.id);
    const wakeRes = await wake(target.id);
    assert.equal(wakeRes.status, 200, 'a wake request while held is accepted and queued');
    await sleep(300);
    assert.equal(starts(await state(target.id)), starts(before), 'a wake-up must not start an agent while the project is held');

    const resumeRes = await fetch(`${base}/api/projects/${target.id}/unhold`, { method: 'POST', headers });
    assert.equal(resumeRes.status, 200, 'resume must succeed');
    assert.ok(await waitFor(async () => starts(await state(target.id)) > starts(before)), 'the held wake-up must run after resume');
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    for (let i = 0; i < 60 && child.exitCode === null; i++) await sleep(50);
    if (child.exitCode === null) child.kill('SIGKILL');
    rmSync(home, { recursive: true, force: true });
  }
});
