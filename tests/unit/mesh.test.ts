import assert from 'node:assert/strict';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import express from 'express';
import { checkUrl, codeView, newCode, cancelCode, meshRouter } from '../../server/mesh.ts';

test('https is accepted anywhere; plain http only on the tailnet or this machine', () => {
  assert.equal(checkUrl('https://selfdrive.example.com/', 'internet'), 'https://selfdrive.example.com');
  assert.equal(checkUrl('selfdrive.example.com', 'internet'), 'https://selfdrive.example.com');
  assert.equal(checkUrl('100.101.102.103', 'tailscale'), 'http://100.101.102.103:4391');
  assert.equal(checkUrl('http://100.101.102.103:1881', 'tailscale'), 'http://100.101.102.103:1881');
  assert.equal(checkUrl('http://mac.tail1234.ts.net:1881', 'tailscale'), 'http://mac.tail1234.ts.net:1881');
  assert.equal(checkUrl('http://127.0.0.1:4399', 'local'), 'http://127.0.0.1:4399');
  assert.throws(() => checkUrl('http://203.0.113.5:1881', 'internet'), /https/i);
  assert.throws(() => checkUrl('http://100.200.1.1:1881', 'tailscale'), /https/i); // outside 100.64.0.0/10
  assert.throws(() => checkUrl('http://example.com', 'tailscale'), /https/i);
});

test('pairing codes are short, unambiguous and expire', () => {
  const { code, expires } = newCode();
  assert.match(code, /^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$/);
  assert.ok(expires - Date.now() > 9 * 60_000 && expires - Date.now() <= 10 * 60_000);
  assert.equal(codeView()?.triesLeft, 20);
  cancelCode();
  assert.equal(codeView(), null);
});

test('an invalid pairing payload does not consume a correct code', async () => {
  const home = process.env.SELFDRIVE_HOME!;
  writeFileSync(join(home, 'node.json'), JSON.stringify({ id: 'test-local', name: 'Local', enabled: true, publicUrl: null }));

  const app = express();
  app.use('/mesh', meshRouter(express.Router()));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as { port: number }).port;
  const post = (body: unknown) =>
    fetch(`http://127.0.0.1:${port}/mesh/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  try {
    const { code } = newCode();
    const bad = await post({ code, from: {} });
    assert.equal(bad.status, 400, 'malformed peer data should be rejected');
    const good = await post({ code, from: { id: 'test-peer', name: 'Peer', token: 'peer-token-1234567890', version: '0.2.1' } });
    assert.equal(good.status, 200, 'a correct code should survive an invalid payload');
  } finally {
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
    cancelCode();
  }
});
