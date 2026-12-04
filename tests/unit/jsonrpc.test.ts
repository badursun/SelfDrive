import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const moduleUrl = new URL('../../server/jsonrpc.ts', import.meta.url).href;

// The child answers one JSON-RPC request and is then stopped. If request() leaves a timer behind,
// this child does not exit until that timer fires, so wall time proves the lifecycle contract.
const peer = [
  "process.stdin.setEncoding('utf8');",
  "let buf = '';",
  "process.stdin.on('data', (d) => {",
  '  buf += d;',
  "  for (let nl; (nl = buf.indexOf('\\n')) >= 0; ) {",
  '    const line = buf.slice(0, nl).trim();',
  '    buf = buf.slice(nl + 1);',
  '    if (!line) continue;',
  '    const m = JSON.parse(line);',
  "    process.stdout.write(JSON.stringify({ id: m.id, ...JSON.parse(process.env.SD_REPLY) }) + '\\n');",
  '  }',
  '});',
].join('\n');

const script = `
const { JsonRpcProcess } = await import(process.env.SD_MODULE);
const mode = process.env.SD_MODE;
const rpc = new JsonRpcProcess(process.execPath, ['-e', process.env.SD_PEER], { cwd: process.cwd(), strict: false });
const exited = new Promise((resolve) => rpc.child.once('exit', resolve));
try {
  const got = await rpc.request('ping', {}, mode === 'control' ? 0 : 2500);
  if (mode === 'error') throw new Error('expected a rejection');
  if (got !== 'pong') throw new Error('bad result: ' + got);
} catch (e) {
  if (mode !== 'error' || !String(e.message).includes('boom')) throw e;
}
rpc.kill();
await exited;
`;

function run(mode: 'control' | 'success' | 'error', reply: Record<string, unknown>) {
  const started = Date.now();
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: root,
    encoding: 'utf8',
    timeout: 6000,
    env: { ...process.env, SD_MODULE: moduleUrl, SD_PEER: peer, SD_MODE: mode, SD_REPLY: JSON.stringify(reply) },
  });
  return { ms: Date.now() - started, ...r };
}

test('settled JSON-RPC requests do not keep the process alive for their timeout', () => {
  const control = run('control', { result: 'pong' });
  assert.equal(control.status, 0, `control failed: ${control.stderr}`);
  assert.ok(control.ms < 1200, `control should exit promptly, took ${control.ms}ms`);

  const ok = run('success', { result: 'pong' });
  assert.equal(ok.status, 0, `success case failed: ${ok.stderr}`);
  assert.ok(ok.ms < 1200, `successful request kept the process alive ${ok.ms}ms`);

  const bad = run('error', { error: { message: 'boom' } });
  assert.equal(bad.status, 0, `error case failed: ${bad.stderr}`);
  assert.ok(bad.ms < 1200, `rejected request kept the process alive ${bad.ms}ms`);
});
