import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';

process.env.SELFDRIVE_HOME = mkdtempSync(join(tmpdir(), 'sd-pty-agent-'));
process.env.SELFDRIVE_PORT = '4391';

const { PtyAgent, lastAssistantFromTranscript } = await import('../../server/agents/pty.ts');

function fakeAgent(failTerm: boolean) {
  const calls: string[] = [];
  let onExit: ((info: { exitCode: number }) => void) | null = null;
  const term = {
    onExit(cb: (info: { exitCode: number }) => void) {
      onExit = cb;
      return this;
    },
    kill(sig: string) {
      calls.push(sig);
      if (sig === 'SIGTERM' && failTerm) throw new Error('term already gone');
      if (sig === 'SIGTERM' && !failTerm) onExit?.({ exitCode: 0 });
    },
  };
  const agent = {
    stopping: false,
    quietTimer: null,
    dialogTimer: null,
    term,
    states: [] as string[],
    setState(state: string) {
      this.states.push(state);
    },
  };
  return { agent, calls };
}

test('stop cancels its kill timer when SIGTERM cannot be sent', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const ok = fakeAgent(false);
    await PtyAgent.prototype.stop.call(ok.agent as any);
    mock.timers.tick(4000);
    assert.deepEqual(ok.calls, ['SIGTERM'], 'control: normal stop sends only SIGTERM');

    const bad = fakeAgent(true);
    await PtyAgent.prototype.stop.call(bad.agent as any);
    mock.timers.tick(4000);
    assert.ok(!bad.calls.includes('SIGKILL'), 'a failed TERM must not leave a delayed KILL');
  } finally {
    mock.timers.reset();
  }
});

test('a malformed transcript line does not hide the last assistant message', () => {
  const assistant = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'the real last answer' }] } });
  const other = JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: 'a later user line' }] } });
  const control = join(process.env.SELFDRIVE_HOME!, 'clean.jsonl');
  writeFileSync(control, `${assistant}\n${other}\n`);
  assert.equal(lastAssistantFromTranscript(control), 'the real last answer', 'control: clean transcript returns the assistant text');

  const target = join(process.env.SELFDRIVE_HOME!, 'malformed.jsonl');
  writeFileSync(target, `${assistant}\nnot-json\n${other}\n`);
  assert.equal(lastAssistantFromTranscript(target), 'the real last answer', 'one malformed line must not hide an earlier assistant message');
});
