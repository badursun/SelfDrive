import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// The local API accepts a 256 MB body for project import. Its gate must answer BEFORE express.json, or anyone who
// can reach loopback makes the daemon buffer that body before authentication. Whether the body was parsed is
// visible in the status code: 400 (body-parser) means it was read first, 401 means the gate refused.
const home = mkdtempSync(join(tmpdir(), 'sd-local-order-'));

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

test('the local API refuses an unauthenticated body before parsing it', async () => {
  const port = await freePort();
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, SELFDRIVE_HOME: home, SELFDRIVE_PORT: String(port), SELFDRIVE_OUTBOX_MS: '3600000' },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn: () => Promise<boolean> | boolean) => {
    for (let i = 0; i < 200; i++) {
      try {
        if (await fn()) return true;
      } catch {}
      await sleep(50);
    }
    return false;
  };
  const send = (tok: string, body: string) =>
    fetch(`${base}/api/local/projects/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-selfdrive-local': tok },
      body,
    });

  try {
    assert.equal(await waitFor(async () => (await fetch(`${base}/api/auth/status`)).ok), true, 'daemon did not start');
    assert.equal(await waitFor(() => existsSync(join(home, 'local-token'))), true, 'local token was not written');
    const token = readFileSync(join(home, 'local-token'), 'utf8').trim();

    // control: the real token reaches the route, so a 401 below cannot be "the route is missing"
    const good = await send(token, '{}');
    assert.notEqual(good.status, 401, 'control: the real token must pass the gate');
    await good.text();

    // control: a wrong token with a well-formed body is refused
    const wrongValid = await send('nope', '{"a":1}');
    assert.equal(wrongValid.status, 401, 'control: a wrong token is refused');
    await wrongValid.text();

    // the defect: a body bigger than the small limit that is not valid JSON, from an unauthenticated caller
    const wrongBad = await send('nope', '{"a":"' + 'x'.repeat(200_000));
    const text = await wrongBad.text();
    assert.equal(
      wrongBad.status,
      401,
      `an unauthenticated body must not be parsed first (got ${wrongBad.status}: ${text.slice(0, 60).replace(/\s+/g, ' ')})`,
    );
  } finally {
    child.kill('SIGTERM');
    await sleep(300);
    child.kill('SIGKILL');
  }
});
