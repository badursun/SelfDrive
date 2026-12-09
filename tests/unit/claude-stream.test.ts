import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const moduleUrl = new URL('../../server/agents/claudeStream.ts', import.meta.url).href;

// The fake CLI is an external boundary; the agent itself is the production class under test.
const harness = `
const failureKinds = [];
const turnEnds = [];
const host = {
  project: { id: 'p', path: process.env.SELFDRIVE_HOME, settings: { skills: [] } },
  role: 'manager',
  mcpUrl: 'http://127.0.0.1:1/mcp',
  systemPrompt: 'probe',
  session: null,
  saveSession() {},
  onStatus() {}, onChat() {}, onChatDelta() {}, onPty() {}, onTurnStart() {},
  onCompact() {}, onEvent() {}, onLimit() {}, onFailure(f) { failureKinds.push(f.kind); }, onSubagent() {},
  onTurnEnd(info) { turnEnds.push(info); },
  termSize: null, onToolDone() {}, runningSubagents: () => 0, turnSettled: () => false,
  autoApprove: false, livePermission: 'auto', pendingRestart: false,
};
const { ClaudeStreamAgent } = await import(process.env.SD_MODULE);
const agent = new ClaudeStreamAgent(host, { adapter: 'claude', model: null, effort: null, permission: 'acceptEdits' }, process.env.SD_BIN);
try {
  await agent.start();
  // wait until the fake CLI has set up its stdin (closed or not): a fixed delay races a slow shell start (macOS)
  const { existsSync } = await import('node:fs');
  for (let i = 0; i < 300 && !existsSync(process.env.SD_READY); i++) await new Promise((r) => setTimeout(r, 10));
  await agent.send('hello');
  await new Promise((r) => setTimeout(r, 500));
  console.log(JSON.stringify({ state: agent.state, failures: failureKinds, turns: turnEnds.length }));
} finally {
  agent.child?.kill('SIGKILL');
}
process.exit(0);
`;

function run(bin: string, home: string) {
  return spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', harness], {
    cwd: root,
    encoding: 'utf8',
    timeout: 8000,
    env: { ...process.env, SELFDRIVE_HOME: home, SELFDRIVE_PORT: '4391', SD_MODULE: moduleUrl, SD_BIN: bin, SD_READY: join(home, `ready-${Date.now()}-${Math.random()}`) },
  });
}

test('a Claude stream reports a closed stdin instead of crashing', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'sd-claude-stream-'));
  const open = join(home, 'open.sh');
  const closed = join(home, 'closed.sh');
  writeFileSync(open, '#!/bin/sh\ntouch "$SD_READY"\nsleep 5\n', { mode: 0o755 });
  writeFileSync(closed, '#!/bin/sh\nexec 0<&-\ntouch "$SD_READY"\nsleep 5\n', { mode: 0o755 });
  chmodSync(open, 0o755);
  chmodSync(closed, 0o755);
  t.after(() => rmSync(home, { recursive: true, force: true }));

  const control = run(open, home);
  const c = JSON.parse(control.stdout.trim().split('\n').at(-1) ?? '{}');
  assert.equal(control.status, 0, `control failed: ${control.stderr}`);
  assert.equal(c.state, 'working', 'control: an open stdin keeps the agent running');
  assert.deepEqual(c.failures, [], 'control: an open stdin is not a failure');

  const target = run(closed, home);
  const body = target.stdout.trim().split('\n').at(-1) ?? '';
  assert.equal(target.status, 0, `a closed stdin must not crash (status ${target.status}): ${target.stderr}`);
  const parsed = JSON.parse(body);
  assert.ok(parsed.failures.length, 'a closed stdin must be reported as a failure');
  assert.equal(parsed.state, 'error', 'a failed stdin must put the agent in error state');
});

test('a Claude CLI exit during a turn is reported as a failed turn', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'sd-claude-exit-'));
  const exit = join(home, 'exit.sh');
  writeFileSync(exit, '#!/bin/sh\ntouch "$SD_READY"\nIFS= read -r line\nexit 1\n', { mode: 0o755 });
  chmodSync(exit, 0o755);
  t.after(() => rmSync(home, { recursive: true, force: true }));

  const res = run(exit, home);
  assert.equal(res.status, 0, `a CLI exit must not crash the daemon: ${res.stderr}`);
  const parsed = JSON.parse(res.stdout.trim().split('\n').at(-1) ?? '{}');
  assert.equal(parsed.state, 'error', 'the agent is no longer running');
  assert.ok(parsed.failures.length >= 1, 'the orchestrator must receive the failed turn');
  assert.ok(parsed.turns >= 1, 'the turn must be closed (onTurnEnd)');
});

// A binary can pass resolveBin() (executable file) and still fail to spawn (bad interpreter).
// The spawn error is an external boundary; the agent itself is the production class under test.
const SPAWN_HARNESS = `
const failures = [];
const turnEnds = [];
const host = {
  project: { id: 'p', path: process.env.SELFDRIVE_HOME, settings: { skills: [] } },
  role: 'developer',
  mcpUrl: 'http://127.0.0.1:1/mcp',
  systemPrompt: 'probe',
  session: null,
  saveSession() {}, takePickedSession() { return null; },
  onStatus() {}, onChat() {}, onChatDelta() {}, onPty() {}, onTurnStart() {},
  onCompact() {}, onEvent() {}, onLimit() {}, onFailure(f) { failures.push(f.kind); }, onSubagent() {},
  onTurnEnd(info) { turnEnds.push(info); },
  termSize: null, onToolDone() {}, runningSubagents: () => 0, turnSettled: () => false,
  autoApprove: false, livePermission: 'auto', pendingRestart: false,
};
const { ClaudeStreamAgent } = await import(process.env.SD_MODULE);
const agent = new ClaudeStreamAgent(host, { adapter: 'claude', model: null, effort: null, permission: 'auto' }, process.env.SD_BIN);
await agent.start();
await new Promise((r) => setTimeout(r, 600));
console.log(JSON.stringify({ state: agent.state, failures, turns: turnEnds.length }));
agent.child?.kill('SIGKILL');
process.exit(0);
`;

function runSpawn(bin: string, home: string) {
  return spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', SPAWN_HARNESS], {
    cwd: root,
    encoding: 'utf8',
    timeout: 8000,
    env: { ...process.env, SELFDRIVE_HOME: home, SELFDRIVE_PORT: '4391', SD_MODULE: moduleUrl, SD_BIN: bin },
  });
}

test('a Claude spawn error is reported as a failed turn', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'sd-claude-spawn-error-'));
  const healthy = join(home, 'healthy.sh');
  const broken = join(home, 'broken.sh');
  writeFileSync(healthy, '#!/bin/sh\nsleep 5\n');
  writeFileSync(broken, '#!/definitely/missing/interpreter\nexit 0\n');
  chmodSync(healthy, 0o755);
  chmodSync(broken, 0o755);
  t.after(() => rmSync(home, { recursive: true, force: true }));

  const control = runSpawn(healthy, home);
  const c = JSON.parse(control.stdout.trim().split('\n').at(-1) ?? '{}');
  assert.equal(control.status, 0, `control failed: ${control.stderr}`);
  assert.equal(c.state, 'idle', 'control: a healthy spawn starts idle');
  assert.deepEqual(c.failures, [], 'control: a healthy spawn is not a failure');
  assert.equal(c.turns, 0, 'control: a healthy spawn does not close a turn');

  const target = runSpawn(broken, home);
  const body = target.stdout.trim().split('\n').at(-1) ?? '';
  assert.equal(target.status, 0, `a spawn error must not crash: ${target.stderr}`);
  const parsed = JSON.parse(body);
  assert.equal(parsed.state, 'error', 'a failed spawn puts the agent in error state');
  assert.equal(parsed.failures.length, 1, 'a failed spawn must be reported to onFailure');
  assert.equal(parsed.turns, 1, 'a failed spawn must close the turn');
});
