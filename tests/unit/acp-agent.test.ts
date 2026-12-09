import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.SELFDRIVE_HOME = mkdtempSync(join(tmpdir(), 'sd-acp-agent-'));
process.env.SELFDRIVE_PORT = '4391';

const { AcpAgent } = await import('../../server/agents/acp.ts');

const harness = () => {
  const items: any[] = [];
  const host = {
    project: { id: 'p', path: '/tmp', name: 'Test' },
    role: 'developer',
    mcpUrl: 'http://127.0.0.1:1',
    hookUrl: 'http://127.0.0.1:1',
    systemPrompt: 'System prompt',
    session: null,
    termSize: null,
    autoApprove: false,
    livePermission: 'auto',
    pendingRestart: false,
    onStatus() {},
    onChat: (item: any) => items.push(item),
    onChatDelta() {},
    onPty() {},
    onTurnStart() {},
    onTurnEnd() {},
    onCompact() {},
    onEvent() {},
    onLimit() {},
    onFailure() {},
    onSubagent() {},
    onToolDone() {},
    runningSubagents: () => 0, turnSettled: () => false,
    saveSession() {},
  };
  const agent = new (AcpAgent as any)(host, { adapter: 'custom', model: null, effort: null, permission: 'default' }, '/bin/true', []);
  agent.sessionId = 'session-1';
  agent.rpc = { request: () => new Promise(() => {}), notify() {} };
  return { agent, items };
};
const chunk = (text: string, sessionUpdate = 'agent_message_chunk') => ({ sessionUpdate, content: { type: 'text', text } });

test('ACP reasoning chunks start a new chat item on each turn', async () => {
  const control = harness();
  await control.agent.send('first turn');
  control.agent.onUpdate(chunk('first answer'));
  await control.agent.send('second turn');
  control.agent.onUpdate(chunk('second answer'));
  const messages = control.items.filter((i) => i.kind === 'agent');
  assert.equal(messages.length, 2, 'control: two message chunks produce two items');
  assert.notEqual(messages[0].id, messages[1].id, 'control: message items reset between turns');

  const target = harness();
  await target.agent.send('first turn');
  target.agent.onUpdate(chunk('first thought', 'agent_thought_chunk'));
  await target.agent.send('second turn');
  target.agent.onUpdate(chunk('second thought', 'agent_thought_chunk'));
  const thoughts = target.items.filter((i) => i.kind === 'reasoning');
  assert.equal(thoughts.length, 2, 'two reasoning chunks produce two items');
  assert.notEqual(thoughts[0].id, thoughts[1].id, 'a new turn must not reuse the previous reasoning item');
  assert.equal(thoughts[0].text, 'first thought', 'the previous reasoning text must be kept');
  assert.equal(thoughts[1].text, 'second thought', 'the new reasoning must not be mixed with the previous turn');
});

test('a failed first ACP prompt keeps the system brief for the retry', async () => {
  const SYSTEM = 'ACP_SYSTEM_BRIEF_PROOF';
  const settle = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  const setup = (requests: (() => any)[]) => {
    const bodies: string[] = [];
    const failures: any[] = [];
    const host = {
      project: { id: 'p', path: '/tmp', name: 'Test' },
      role: 'manager',
      mcpUrl: 'http://127.0.0.1:1',
      hookUrl: 'http://127.0.0.1:1',
      systemPrompt: SYSTEM,
      session: null,
      termSize: null,
      autoApprove: false,
      livePermission: 'auto',
      pendingRestart: false,
      onStatus() {},
      onChat() {},
      onChatDelta() {},
      onPty() {},
      onTurnStart() {},
      onTurnEnd() {},
      onCompact() {},
      onEvent() {},
      onLimit() {},
      onFailure: (f: any) => failures.push(f),
      onSubagent() {},
      onToolDone() {},
      runningSubagents: () => 0, turnSettled: () => false,
      saveSession() {},
    };
    const agent = new (AcpAgent as any)(host, { adapter: 'custom', model: null, effort: null, permission: 'default' }, '/bin/true', []);
    agent.sessionId = 'session-1';
    agent.rpc = {
      async request(method: string, params: any) {
        assert.equal(method, 'session/prompt');
        bodies.push(params.prompt[0].text);
        return requests[bodies.length - 1]();
      },
    };
    return { agent, bodies, failures };
  };

  const control = setup([() => ({ stopReason: 'end_turn' }), () => ({ stopReason: 'end_turn' })]);
  await control.agent.send('first question');
  await settle();
  await control.agent.send('second question');
  await settle();
  assert.match(control.bodies[0], new RegExp(SYSTEM), 'control: the delivered first prompt carries the brief');
  assert.doesNotMatch(control.bodies[1], new RegExp(SYSTEM), 'control: the next delivered prompt does not repeat it');

  const target = setup([() => Promise.reject(new Error('transport failed')), () => ({ stopReason: 'end_turn' })]);
  await target.agent.send('first question');
  await settle();
  assert.equal(target.failures.length, 1, 'setup: the failed prompt is reported');
  await target.agent.send('retry after transport failure');
  await settle();
  assert.match(target.bodies[1], new RegExp(SYSTEM), 'a retry after a failed first prompt must still carry the brief');
});
