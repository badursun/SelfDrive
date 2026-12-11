import assert from 'node:assert/strict';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import express from 'express';
import { checkUrl, codeView, newCode, cancelCode, meshRouter, peers } from '../../server/mesh.ts';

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

test('a relayed pairing with a loopback address is refused without consuming the code', async () => {
  const home = process.env.SELFDRIVE_HOME!;
  writeFileSync(join(home, 'node.json'), JSON.stringify({ id: 'test-local', name: 'Local', enabled: true, publicUrl: null }));

  const app = express();
  app.use('/mesh', meshRouter(express.Router()));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as { port: number }).port;
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    fetch(`http://127.0.0.1:${port}/mesh/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

  try {
    // Control: the installer on this machine may name its own loopback address.
    const localCode = newCode().code;
    const local = await post({
      code: localCode,
      from: { id: 'peer-loopback-local', name: 'LocalPeer', url: 'http://127.0.0.1:1881', via: 'local', token: 'local-token-1234567890', version: '1' },
    });
    assert.equal(local.status, 200, 'local pairing with a loopback URL must work');
    assert.equal(peers().find((p) => p.id === 'peer-loopback-local')?.url, 'http://127.0.0.1:1881');

    // A relayed caller pointing us at our own ports is refused; the one-time code survives.
    const code = newCode().code;
    const remote = await post(
      {
        code,
        from: { id: 'peer-loopback-remote', name: 'RemotePeer', url: 'http://127.0.0.1:1881', via: 'local', token: 'remote-token-1234567890', version: '1' },
      },
      { 'x-forwarded-for': '203.0.113.7' },
    );
    assert.equal(remote.status, 400, 'a relayed loopback address must be rejected');
    assert.equal(codeView()?.code, code, 'a refused pairing must not consume the code');
    assert.equal(peers().some((p) => p.id === 'peer-loopback-remote'), false, 'a refused pairing must not store a peer');

    // The whole 127.0.0.0/8 is loopback, not just 127.0.0.1; URL hostname keeps 127.0.0.2 verbatim.
    for (const host of ['127.0.0.2', '127.42.7.9']) {
      const c = newCode().code;
      const other = await post(
        {
          code: c,
          from: { id: `peer-loopback-${host}`, name: 'RemotePeer', url: `https://${host}:1881`, via: 'internet', token: 'another-token-1234567890', version: '1' },
        },
        { 'x-forwarded-for': '203.0.113.7' },
      );
      assert.equal(other.status, 400, `a relayed peer must not point us at ${host}`);
      assert.equal(peers().some((p) => p.id === `peer-loopback-${host}`), false, `${host} must not be stored`);
    }
  } finally {
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
    cancelCode();
  }
});
