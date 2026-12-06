import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, mock, test } from 'node:test';

const root = mkdtempSync(join(tmpdir(), 'sd-pty-quiet-'));
const saved = { HOME: process.env.HOME, SELFDRIVE_HOME: process.env.SELFDRIVE_HOME, SELFDRIVE_PORT: process.env.SELFDRIVE_PORT };
process.env.HOME = root;
process.env.SELFDRIVE_HOME = join(root, 'home');
process.env.SELFDRIVE_PORT = '4391';
mkdirSync(process.env.SELFDRIVE_HOME, { recursive: true });

const fakeProcesses: {
  data?: (data: string) => void;
  exit?: (info: { exitCode: number }) => void;
  write(): void;
  resize(): void;
  kill(): void;
  pid(): number;
}[] = [];
const require = createRequire(import.meta.url);
const pty = require('node-pty');
pty.spawn = () => {
  const child = {
    onData(cb: (data: string) => void) {
      this.data = cb;
      return this;
    },
    onExit(cb: (info: { exitCode: number }) => void) {
      this.exit = cb;
      return this;
    },
    write() {},
    resize() {},
    kill() {},
    pid: () => 4242,
  };
  fakeProcesses.push(child);
  return child;
};
syncBuiltinESMExports();

const { PtyAgent } = await import('../../server/agents/pty.ts');

after(() => {
  rmSync(root, { recursive: true, force: true });
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function makeAgent() {
  const host = {
    role: 'developer',
    project: { id: 'p', path: root, name: 'Probe' },
    session: null,
    termSize: null,
    onPty() {},
    onStatus() {},
    onEvent() {},
    onChat() {},
    onChatDelta() {},
    onTurnStart() {},
    onTurnEnd(info: unknown) {
      this.turnEnds.push(info);
    },
    onCompact() {},
    onLimit() {},
    onFailure() {},
    onSubagent() {},
    onToolDone() {},
    turnEnds: [] as unknown[],
  };
  const agent = new PtyAgent(host, { adapter: 'probe', model: null, effort: null, permission: 'auto' }, {
    cmd: process.execPath,
    args: [],
    completion: 'quiet',
    quietMs: 1000,
  });
  return { agent, host };
}

test('a quiet agent that exits stays stopped instead of resuming its quiet timer', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  fakeProcesses.length = 0;
  try {
    const control = makeAgent();
    await control.agent.start();
    control.agent.state = 'working';
    fakeProcesses.at(-1)?.data?.('working output');
    mock.timers.tick(1000);
    assert.equal(control.agent.state, 'idle', 'control: a live quiet agent becomes idle on its quiet timer');
    assert.equal(control.host.turnEnds.length, 1, 'control: a live quiet turn ends once');

    const target = makeAgent();
    await target.agent.start();
    target.agent.state = 'working';
    fakeProcesses.at(-1)?.data?.('working output');
    fakeProcesses.at(-1)?.exit?.({ exitCode: 0 });
    assert.equal(target.agent.state, 'stopped', 'control: the exited process is stopped immediately');

    mock.timers.tick(1000);
    assert.equal(target.agent.state, 'stopped', 'FAIL: a stale quiet timer resumed a dead process');
    assert.equal(target.host.turnEnds.length, 0, 'FAIL: an exited process reported a turn end after exit');
  } finally {
    mock.timers.reset();
  }
});
