import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import express from 'express';

type Headers = Record<string, string>;
type JsonObject = Record<string, unknown>;

interface JsonResponse {
  status: number;
  body: JsonObject;
}

const originalHome = process.env.SELFDRIVE_HOME;
const originalPort = process.env.SELFDRIVE_PORT;
const home = mkdtempSync(join(tmpdir(), 'sd-auth-proxy-header-'));
mkdirSync(home, { recursive: true });
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';
writeFileSync(join(home, 'node.json'), JSON.stringify({ id: 'local-node', name: 'Local', enabled: true, publicUrl: null }));

const auth = await import('../../server/auth.ts');
const mesh = await import('../../server/mesh.ts');

const requestJson = (port: number, path: string, method: string, headers: Headers, body?: JsonObject): Promise<JsonResponse> =>
  new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        path,
        method,
        headers: {
          host: `127.0.0.1:${port}`,
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (raw += chunk));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode ?? 0, body: raw ? (JSON.parse(raw) as JsonObject) : {} });
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });

test('an empty proxy header is still a proxy header for local-only trust boundaries', async (t) => {
  const app = express();
  app.get('/probe/auth', (req, res) => res.json({ local: auth.isLocal(req) }));
  app.use('/mesh', mesh.meshRouter(express.Router()));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string', 'setup: an ephemeral TCP port must be available');
  const port = address.port;

  t.after(async () => {
    mesh.cancelCode();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    if (originalHome === undefined) delete process.env.SELFDRIVE_HOME;
    else process.env.SELFDRIVE_HOME = originalHome;
    if (originalPort === undefined) delete process.env.SELFDRIVE_PORT;
    else process.env.SELFDRIVE_PORT = originalPort;
    rmSync(home, { recursive: true, force: true });
  });

  const local = await requestJson(port, '/probe/auth', 'GET', {});
  assert.equal(local.status, 200, 'control: the local probe must be reachable');
  assert.equal(local.body.local, true, 'control: a direct loopback request without proxy headers is local');

  const proxied = await requestJson(port, '/probe/auth', 'GET', { 'x-forwarded-for': '203.0.113.7' });
  assert.equal(proxied.body.local, false, 'control: a populated forwarded header marks a relayed request');

  for (const header of ['x-forwarded-for', 'cf-connecting-ip', 'x-real-ip', 'forwarded'] as const) {
    const empty = await requestJson(port, '/probe/auth', 'GET', { [header]: '' });
    assert.equal(empty.body.local, false, `FAIL: an empty ${header} header was treated as a direct local request`);
  }

  const pair = async (id: string, headers: Headers) => {
    const { code } = mesh.newCode();
    const result = await requestJson(port, '/mesh/pair', 'POST', headers, {
      code,
      from: {
        id,
        name: `Peer ${id}`,
        url: 'http://127.0.0.1:4399',
        via: 'local',
        token: `peer-token-${id}-0123456789`,
        version: '0.2.3',
      },
    });
    return { result, code };
  };

  const direct = await pair('direct-peer', {});
  assert.equal(direct.result.status, 200, 'control: a genuinely local peer may use a loopback callback');
  assert.equal(mesh.peers().find((p) => p.id === 'direct-peer')?.url, 'http://127.0.0.1:4399');

  for (const [id, headers] of [
    ['proxied-peer', { 'x-forwarded-for': '203.0.113.7' }],
    ['empty-header-peer', { 'x-forwarded-for': '' }],
  ] as const) {
    const { result, code } = await pair(id, headers);
    assert.equal(result.status, 400, `FAIL: relayed ${id} with a loopback callback was accepted`);
    assert.equal(mesh.codeView()?.code, code, 'a refused pairing must not consume the one-time code');
    assert.equal(mesh.peers().some((p) => p.id === id), false, 'a refused pairing must not store a peer');
  }
});
