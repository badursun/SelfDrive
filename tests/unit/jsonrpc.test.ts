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
const broken = mode === 'stdin';
const cmd = broken ? '/bin/sh' : process.execPath;
const args = broken ? ['-c', 'sleep 0.2; exec 0<&-; sleep 0.5'] : ['-e', process.env.SD_PEER];
const rpc = new JsonRpcProcess(cmd, args, { cwd: process.cwd(), strict: false });
const exited = new Promise((resolve) => rpc.child.once('exit', resolve));
try {
  if (mode === 'stdin') {
    await new Promise((r) => setTimeout(r, 400));
    let rejected = false;
    try {
      await rpc.request('probe', {}, 1000);
    } catch (e) {
      rejected = /EPIPE|write/i.test(String(e.message));
    }
    if (!rejected) throw new Error('broken stdin did not reject the request');
  } else {
    const got = await rpc.request('ping', {}, mode === 'control' ? 0 : 2500);
    if (mode === 'error') throw new Error('expected a rejection');
    if (got !== 'pong') throw new Error('bad result: ' + got);
  }
} catch (e) {
  if (mode === 'data') {
    if (e.data?.code !== 'usageLimitExceeded') throw new Error('error data lost');
  } else if (mode === 'structured') {
    if (e.codexErrorInfo !== 'usageLimitExceeded') throw new Error('structured error lost');
  } else if (mode !== 'error' || !String(e.message).includes('boom')) throw e;
} finally {
  rpc.kill();
  await exited;
}
`;

function run(mode: 'control' | 'success' | 'error' | 'stdin' | 'structured' | 'data', reply: Record<string, unknown>) {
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

test('a JSON-RPC error response keeps its structured provider code', () => {
  const r = run('structured', { error: { message: 'turn failed', codexErrorInfo: 'usageLimitExceeded' } });
  assert.equal(r.status, 0, `structured error case failed: ${r.stderr}`);
});

test('a JSON-RPC error response keeps its structured data for the transport', () => {
  const control = run('structured', { error: { message: 'turn failed', codexErrorInfo: 'usageLimitExceeded' } });
  assert.equal(control.status, 0, `control failed: ${control.stderr}`);
  const r = run('data', { error: { message: 'transport failed', data: { code: 'usageLimitExceeded' } } });
  assert.equal(r.status, 0, `error data case failed: ${r.stderr}`);
});

test('a broken JSON-RPC stdin rejects the request without an uncaught error', () => {
  const control = run('control', { result: 'pong' });
  assert.equal(control.status, 0, `control failed: ${control.stderr}`);

  const broken = run('stdin', {});
  assert.equal(broken.status, 0, `broken stdin case failed: ${broken.stderr}`);
  assert.doesNotMatch(broken.stderr, /EPIPE|uncaught/i, 'stdin error must be handled');
  assert.ok(broken.ms < 2000, `broken stdin request took ${broken.ms}ms`);
});
