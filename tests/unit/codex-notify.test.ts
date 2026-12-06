import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { test } from 'node:test';

const hook = new URL('../../server/hooks/codex-notify.mjs', import.meta.url).pathname;

test('a broken chained Codex notify does not stop SelfDrive from being notified', async () => {
  const home = mkdtempSync(`${tmpdir()}/sd-codex-notify-`);
  const received: string[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      received.push(body);
      // Give a child 'error' event time to arrive before the hook's own fetch resolves.
      setTimeout(() => res.end('ok'), 250);
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/hook`;
  const run = (args: string[]) =>
    new Promise<{ code: number | null; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [hook, url, ...args], { env: { ...process.env, HOME: home }, stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (d) => (stderr += d));
      child.on('close', (code) => resolve({ code, stderr }));
    });

  try {
    const control = await run(['{"type":"agent-turn-complete"}']);
    assert.equal(control.code, 0, `CONTROL: no chained notify must exit 0 (${control.stderr})`);
    assert.equal(received.length, 1, 'CONTROL: the SelfDrive POST must be received');

    const missing = await run(['/definitely/not/a/notify-command', 'arg', '{"type":"agent-turn-complete"}']);
    assert.equal(missing.code, 0, `a missing chained notify must not crash the hook (${missing.stderr})`);
    assert.equal(received.length, 2, 'the SelfDrive POST must still complete');
    assert.deepEqual(received, ['{"type":"agent-turn-complete"}', '{"type":"agent-turn-complete"}']);
  } finally {
    server.closeAllConnections();
    server.close();
    await new Promise<void>((ok) => server.once('close', ok));
  }
});
