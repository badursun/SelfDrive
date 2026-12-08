import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// This test owns its daemon home and ports; the production modules must be imported after SELFDRIVE_HOME is set.
const home = mkdtempSync(join(tmpdir(), 'sd-agent-action-held-'));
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

test('a held project refuses manual actions that start an agent', async () => {
  const port = await freePort();
  const control = db.projects.create('control', join(home, 'control'), settings());
  const target = db.projects.create('target', join(home, 'target'), settings());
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
      body: JSON.stringify({ code: setupCode, password: 'agent-action-held-pass' }),
    });
    assert.equal(setup.status, 200, 'setup must issue a session');
    const cookie = setup.headers.get('set-cookie')?.split(';')[0] ?? '';
    const headers = { 'content-type': 'application/json', 'x-selfdrive': '1', cookie };

    const state = async (id: string) => (await fetch(`${base}/api/projects/${id}/state`, { headers }).then((r) => r.json())) as any;
    const starts = (data: any) => data.events.filter((e: any) => /manager: starting Sleep/.test(e.text)).length;
    const action = (id: string, name: string) =>
      fetch(`${base}/api/projects/${id}/agents/manager/${name}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      });

    const controlRes = await action(control.id, 'start');
    assert.equal(controlRes.status, 200, 'control: start works in a running project');
    assert.ok(await waitFor(async () => starts(await state(control.id)) > 0), 'control: start event must appear');

    const holdRes = await fetch(`${base}/api/projects/${target.id}/hold`, { method: 'POST', headers });
    assert.equal(holdRes.status, 200, 'setup: hold must succeed');
    const before = await state(target.id);
    assert.ok(before.project.hold, 'setup: target is held');

    for (const name of ['start', 'restart', 'new-session']) {
      const res = await action(target.id, name);
      assert.equal(res.status, 400, `a held project must refuse ${name}`);
    }
    const after = await state(target.id);
    assert.equal(starts(after), starts(before), 'held lifecycle actions must not start an agent behind the user');
    assert.ok(after.project.hold, 'the hold must remain in force');

    const message = await fetch(`${base}/api/projects/${target.id}/agents/manager/message`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'still held' }),
    });
    assert.equal(message.status, 200, 'user messages still reach a held project');
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    for (let i = 0; i < 60 && child.exitCode === null; i++) await sleep(50);
    if (child.exitCode === null) child.kill('SIGKILL');
    rmSync(home, { recursive: true, force: true });
  }
});
