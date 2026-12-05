import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'sd-codex-agent-'));
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

const { CodexAppServerAgent } = await import('../../server/agents/codexAppServer.ts');

function harness() {
  const failures: any[] = [];
  const turns: any[] = [];
  const chats: any[] = [];
  const host = {
    project: { id: 'p', path: '/tmp', name: 'Test' },
    role: 'developer',
    mcpUrl: 'http://127.0.0.1:1',
    hookUrl: 'http://127.0.0.1:1',
    systemPrompt: '',
    session: null,
    termSize: null,
    autoApprove: false,
    livePermission: 'auto',
    pendingRestart: false,
    onStatus() {},
    onChat: (item: any) => chats.push(item),
    onChatDelta() {},
    onPty() {},
    onTurnStart() {},
    onTurnEnd: (info: any) => turns.push(info),
    onEvent() {},
    onFailure: (f: any) => failures.push(f),
    onSubagent() {},
    onToolDone() {},
    runningSubagents: () => 0,
    saveSession() {},
  };
  const agent = new (CodexAppServerAgent as any)(host, { adapter: 'codex', model: null, effort: null, permission: 'auto' }, '/bin/true');
  agent.threadId = 'thread-1';
  return { agent, failures, turns, chats };
}

test('a classified Codex error survives a generic failed completion', () => {
  const control = harness();
  control.agent.onNotification('turn/completed', {
    turn: { status: 'failed', error: { codexErrorInfo: 'usageLimitExceeded', message: 'usage limit reached' } },
  });
  assert.equal(control.failures.at(-1)?.kind, 'limit', 'direct completion error should classify as limit');

  const target = harness();
  target.agent.onNotification('turn/started', { turn: { id: 'turn-1' } });
  target.agent.onNotification('error', { error: { codexErrorInfo: 'usageLimitExceeded', message: 'usage limit reached' } });
  target.agent.onNotification('turn/completed', { turn: { status: 'failed', error: { message: 'turn failed' } } });
  assert.equal(target.failures.length, 1, 'the failure should be reported once');
  assert.equal(target.failures[0]?.kind, 'limit', 'generic completion must not erase the classified error');
});

test('an idle Codex error is reported immediately and not replayed on the next turn', () => {
  const h = harness();
  h.agent.onNotification('error', { error: { codexErrorInfo: 'usageLimitExceeded', message: 'usage limit reached' } });
  assert.equal(h.failures.length, 1, 'an error outside a turn must be reported now');
  assert.equal(h.failures[0]?.kind, 'limit', 'the idle error must keep its classification');

  h.agent.onNotification('turn/started', { turn: { id: 'turn-2' } });
  h.agent.onNotification('turn/completed', { turn: { status: 'completed' } });
  assert.equal(h.failures.length, 1, 'a successful turn must not re-report the idle error');
  assert.equal(h.turns.length, 1, 'the successful turn still ends normally');
});

test('a successful Codex turn does not report an earlier in-turn error', () => {
  const h = harness();
  h.agent.onNotification('turn/started', { turn: { id: 'turn-3' } });
  h.agent.onNotification('error', { error: { codexErrorInfo: 'usageLimitExceeded', message: 'usage limit reached' } });
  h.agent.onNotification('turn/completed', { turn: { status: 'completed' } });
  assert.equal(h.failures.length, 0, 'a completed turn must not report a nonfatal in-turn error');
  assert.equal(h.turns.length, 1, 'the successful turn still ends normally');
});

test('a completed Codex command with no exit code is shown as ok', () => {
  const command = (exitCode: number | null) => ({
    type: 'commandExecution',
    id: `cmd-${exitCode ?? 'null'}`,
    status: 'completed',
    command: 'echo hi',
    aggregatedOutput: 'hi',
    exitCode,
  });
  const control = harness();
  control.agent.onNotification('item/completed', { item: command(0) });
  assert.equal(control.chats.at(-1)?.status, 'ok', 'control: zero exit is ok');

  const target = harness();
  target.agent.onNotification('item/completed', { item: command(null) });
  assert.equal(target.chats.at(-1)?.status, 'ok', 'a protocol-valid null exit code on a completed command must not look failed');

  const failed = harness();
  failed.agent.onNotification('item/completed', { item: { ...command(null), status: 'failed' } });
  assert.equal(failed.chats.at(-1)?.status, 'error', 'a failed command with no exit code is still an error');
});
