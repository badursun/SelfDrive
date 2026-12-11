import assert from 'node:assert/strict';
import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { WebSocketServer } from 'ws';

/** A peer's malformed frame before the browser handshake completes must not crash the daemon. */
test('a relay survives a peer error while the browser handshake is pending', async () => {
  const home = process.env.SELFDRIVE_HOME!;
  const peersFile = join(home, 'peers.json');
  const previous = existsSync(peersFile) ? (await import('node:fs')).readFileSync(peersFile) : null;

  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((r) => wss.once('listening', r));
  const port = (wss.address() as { port: number }).port;
  writeFileSync(peersFile, JSON.stringify([{
    id: 'relay-error-peer', name: 'Peer', url: `http://127.0.0.1:${port}`, via: 'local',
    token: 'peer-token-1234567890abcdef', grant: 'x'.repeat(64), addedAt: Date.now(),
  }]));
  const { relaySocket } = await import('../../server/mesh.ts');

  const uncaught: Error[] = [];
  const onUncaught = (e: Error) => uncaught.push(e);
  process.on('uncaughtException', onUncaught);
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const peer = { readyState: 1, OPEN: 1, on() {}, close() {}, send() {} } as unknown as import('ws').WebSocket;
  // An invalid UTF-8 text frame makes ws emit 'error' on the client.
  wss.on('connection', (ws) => ws._socket.write(Buffer.from([0x81, 0x02, 0xc3, 0x28])));

  try {
    // Control: once the handshake is accepted, the error has its permanent handler.
    relaySocket('relay-error-peer', {} as never, new PassThrough(), Buffer.alloc(0), (cb) => cb(peer));
    await wait(120);
    assert.equal(uncaught.length, 0, `control: unexpected uncaught error ${uncaught[0]?.message ?? ''}`);

    // Target: handshake still pending, so only the temporary guard can catch the peer error.
    uncaught.length = 0;
    const local = new PassThrough();
    relaySocket('relay-error-peer', {} as never, local, Buffer.alloc(0), () => {});
    await wait(120);
    assert.equal(uncaught.length, 0, `peer error escaped while the handshake was pending: ${uncaught[0]?.message ?? ''}`);
    assert.equal(local.destroyed, true, 'a failed relay must close the pending browser socket');
  } finally {
    process.off('uncaughtException', onUncaught);
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    if (previous) writeFileSync(peersFile, previous);
    else if (existsSync(peersFile)) unlinkSync(peersFile);
  }
});
