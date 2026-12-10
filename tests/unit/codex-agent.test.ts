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
  const tools: any[] = [];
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
    onToolDone: (t: any) => tools.push(t),
    runningSubagents: () => 0, turnSettled: () => false,
    saveSession() {},
  };
  const agent = new (CodexAppServerAgent as any)(host, { adapter: 'codex', model: null, effort: null, permission: 'auto' }, '/bin/true');
  agent.threadId = 'thread-1';
  return { agent, failures, turns, chats, tools };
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

test('an upstream Codex internalServerError keeps provider-specific failure classes', () => {
  const explicit = harness();
  explicit.agent.onNotification('error', { error: { codexErrorInfo: 'usageLimitExceeded', message: "You've hit your usage limit · resets 3:45pm" } });
  assert.equal(explicit.failures[0]?.kind, 'limit', 'control: an explicit usage limit stays a limit');

  const genericCode = harness();
  genericCode.agent.onNotification('error', { error: { codexErrorInfo: 'other', message: "You've hit your usage limit · resets 3:45pm" } });
  assert.equal(genericCode.failures[0]?.kind, 'limit', 'control: a generic code classifies its message text');

  const serverError = harness();
  serverError.agent.onNotification('error', { error: { codexErrorInfo: 'internalServerError', message: 'Internal server error (500)' } });
  assert.equal(serverError.failures[0]?.kind, 'transient', 'control: a generic upstream 500 remains transient');

  const opaque = harness();
  opaque.agent.onNotification('error', { error: { codexErrorInfo: 'internalServerError', message: 'upstream request failed' } });
  assert.equal(opaque.failures[0]?.kind, 'transient', 'control: an opaque upstream failure stays transient');

  const target = harness();
  target.agent.onNotification('error', {
    error: { codexErrorInfo: 'internalServerError', message: "You've hit your usage limit · resets 3:45pm" },
  });
  assert.equal(
    target.failures[0]?.kind,
    'limit',
    'FAIL: internalServerError hid provider limit text and would retry the exhausted agent instead of pausing/falling back',
  );
  assert.ok(target.failures[0]?.resetsAt, 'a reported reset time must survive message classification');

  const auth = harness();
  auth.agent.onNotification('error', { error: { codexErrorInfo: 'internalServerError', message: '401 Unauthorized: invalid api key' } });
  assert.equal(auth.failures[0]?.kind, 'auth', 'an upstream auth failure must move to the next link');

  const model = harness();
  model.agent.onNotification('error', { error: { codexErrorInfo: 'internalServerError', message: 'model: claude-foo not found' } });
  assert.equal(model.failures[0]?.kind, 'task', 'an upstream unknown-model failure is a task error');
  assert.equal(model.failures[0]?.badModel, true, 'an upstream unknown-model failure must be marked badModel');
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
  assert.equal(control.tools.at(-1)?.ok, true, 'control: zero exit is successful verification evidence');

  const target = harness();
  target.agent.onNotification('item/completed', { item: command(null) });
  assert.equal(target.chats.at(-1)?.status, 'ok', 'a protocol-valid null exit code on a completed command must not look failed');
  assert.equal(target.tools.at(-1)?.ok, null, 'a completed command without an exit code remains unknown evidence');

  const failed = harness();
  failed.agent.onNotification('item/completed', { item: { ...command(null), status: 'failed' } });
  assert.equal(failed.chats.at(-1)?.status, 'error', 'a failed command with no exit code is still an error');
  assert.equal(failed.tools.at(-1)?.ok, false, 'a failed command without an exit code must be failed verification evidence');
});

test('a failed Codex MCP tool call without an error field is failed evidence', () => {
  const mcp = (status: string, error?: unknown) => ({
    type: 'mcpToolCall',
    id: `mcp-${status}`,
    status,
    server: 'selfdrive',
    tool: 'kanban_update',
    arguments: { task_id: 1, status: 'done' },
    result: { content: [{ type: 'text', text: 'ok' }] },
    error,
  });
  const control = harness();
  control.agent.onNotification('item/completed', { item: mcp('completed') });
  assert.equal(control.chats.at(-1)?.status, 'ok', 'control: a completed MCP call is ok');
  assert.equal(control.tools.at(-1)?.ok, true, 'control: a completed MCP call is successful evidence');

  const explicit = harness();
  explicit.agent.onNotification('item/completed', { item: mcp('failed', { message: 'denied' }) });
  assert.equal(explicit.tools.at(-1)?.ok, false, 'control: an explicit MCP error is failed evidence');

  const target = harness();
  target.agent.onNotification('item/completed', { item: mcp('failed') });
  assert.equal(target.chats.at(-1)?.status, 'error', 'a failed MCP call must be shown as an error');
  assert.equal(target.tools.at(-1)?.ok, false, 'a failed MCP call must be failed verification evidence');
});

/** The turn-start path: a fake JSON-RPC transport (the real Codex app-server is not installed here). */
function sendHarness() {
  const h = harness();
  const calls: { method: string; params: any }[] = [];
  let failTurnStart = 0;
  h.agent.rpc = {
    child: { pid: 1 },
    notify() {},
    respond() {},
    respondError() {},
    kill() {},
    async request(method: string, params: any) {
      calls.push({ method, params });
      if (method === 'turn/start' && failTurnStart > 0) {
        failTurnStart--;
        throw new Error('turn/start failed: usage limit reached');
      }
      if (method === 'turn/start') return { turn: { id: 'turn-1' } };
      return {};
    },
  };
  h.agent.needsSkill = true;
  h.agent.state = 'idle';
  const inputOf = (): any[] => calls.filter((c) => c.method === 'turn/start').at(-1)?.params?.input ?? [];
  return { ...h, calls, inputOf, failNextTurn: () => failTurnStart++ };
}
const carriesSkill = (input: any[]) => input.some((i) => i?.type === 'skill');

test('a turn that fails to start leaves the skill pending and the agent not working', async () => {
  const { agent, inputOf, failNextTurn } = sendHarness();
  failNextTurn();
  await assert.rejects(() => agent.send('go'), /usage limit/);
  assert.notEqual(agent.state, 'working', 'no turn started, so the agent must not claim to be working');

  await agent.send('go again');
  assert.equal(carriesSkill(inputOf()), true, 'the thread still gets the SelfDrive skill on its first real turn');
});

test('a turn that starts carries the skill once and leaves the agent working', async () => {
  const { agent, calls, inputOf } = sendHarness();
  await agent.send('first');
  assert.equal(carriesSkill(inputOf()), true, 'control: the first turn of a fresh thread carries the skill');
  assert.equal(agent.state, 'working', 'control: a started turn leaves the agent working');

  // The second prompt steers the running turn, so read the last request of either kind.
  await agent.send('second');
  assert.equal(carriesSkill(calls.at(-1)?.params?.input ?? []), false, 'control: the skill is not re-attached to every turn');
});

test('a completed MCP tool call is recorded in the evidence trail', () => {
  const h = harness();
  h.agent.onNotification('item/completed', {
    item: { type: 'commandExecution', id: 'shell-item', command: 'echo hi', aggregatedOutput: 'hi', exitCode: 0, status: 'completed' },
  });
  assert.equal(h.tools.length, 1, 'CONTROL: a completed shell call reaches the evidence trail');
  assert.equal(h.tools[0].name, 'shell');

  const item = {
    type: 'mcpToolCall',
    id: 'mcp-item',
    server: 'selfdrive',
    tool: 'kanban_get',
    arguments: { task_id: 7 },
    result: { content: [{ type: 'text', text: 'task found' }] },
    status: 'completed',
  };
  h.agent.onNotification('item/completed', { item });
  assert.equal(h.tools.length, 2, 'a completed MCP tool call must reach the evidence trail');
  assert.deepEqual(h.tools[1], {
    name: 'selfdrive.kanban_get',
    detail: JSON.stringify(item.arguments, null, 1),
    output: 'task found',
    ok: true,
    files: [],
  });
});

test('stopping a Codex agent denies open approvals', async () => {
  const ask = (id: string) => ({
    id,
    role: 'developer' as const,
    source: 'permission' as const,
    autoOption: 'acceptForSession',
    title: 'Run command?',
    detail: 'npm test',
    options: [
      { id: 'accept', label: 'Allow', kind: 'allow' as const },
      { id: 'decline', label: 'Deny', kind: 'deny' as const },
    ],
  });
  const settled = (promise: Promise<string>) =>
    Promise.race([
      promise.then((v) => ({ kind: 'resolve', v }), (e) => ({ kind: 'reject', e })),
      new Promise<{ kind: string; v?: string }>((r) => setTimeout(() => r({ kind: 'pending' }), 100)),
    ]);

  const control = harness();
  const normal = control.agent.addApproval(ask('control'));
  assert.equal(control.agent.resolveApproval('control', 'accept'), true);
  assert.deepEqual(await settled(normal), { kind: 'resolve', v: 'accept' }, 'control: an answered approval settles');

  const target = harness();
  target.agent.rpc = { kill() {} };
  const pending = target.agent.addApproval(ask('target'));
  await target.agent.stop();
  const outcome = await settled(pending);
  assert.equal(outcome.kind, 'resolve', 'stop must settle an open approval, not leave its request pending');
  assert.equal(outcome.v, 'decline', 'stop must deny the open approval');
  assert.equal(target.agent.approvals.size, 0, 'a stopped agent must not retain approvals');
});
