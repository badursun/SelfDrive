import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import util from 'node:util';

process.env.SELFDRIVE_HOME = mkdtempSync(join(tmpdir(), 'sd-processes-test-'));
process.env.SELFDRIVE_PORT = '4391';

// Count the external polls without spawning real ps/lsof, before processes.ts wraps execFile.
const require = createRequire(import.meta.url);
const cp = require('node:child_process');
const calls: string[] = [];
let psOutput = '';
const fake: any = (file: string, args: any, opts: any, cb: any) => {
  calls.push(file);
  cb?.(null, file === '/bin/ps' ? psOutput : '', '');
};
fake[util.promisify.custom] = async (file: string) => {
  calls.push(file);
  return { stdout: file === '/bin/ps' ? psOutput : '', stderr: '' };
};
cp.execFile = fake;
syncBuiltinESMExports();

const db = await import('../../server/db.ts');
const { runtime, disposeRuntime } = await import('../../server/orchestrator.ts');
const { collectProcesses, latestProcesses } = await import('../../server/processes.ts');

const settings = {
  heartbeatMin: 0,
  autopilot: false,
  fullAuto: false,
  maxAutoWakes: 0,
  agents: {
    manager: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
    developer: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
    auditor: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
  },
  instructions: { manager: '', developer: '', auditor: '' },
  auditor: false,
  doneChecks: [],
  skills: [],
  wipLimit: 1,
  phaseAdvance: 'ask' as const,
};
const psCalls = () => calls.filter((f) => f === '/bin/ps').length;
const agent = () => ({
  state: 'working',
  canSteer: true,
  approvals: new Map(),
  pid: () => 999999,
  send: async () => {},
  stop: async () => {},
  status: () => ({}),
});

test('the process watch stops polling ps once the last agent stops', async () => {
  const project = db.projects.create('proc-watch', mkdtempSync(join(tmpdir(), 'sd-processes-repo-')), settings as any);
  const rt = runtime(project.id) as any;
  try {
    rt.agents.developer = agent();
    await collectProcesses();
    const live = psCalls();
    assert.ok(live >= 1, 'setup: a live agent is polled with ps');

    delete rt.agents.developer;
    await collectProcesses();
    assert.equal(psCalls(), live, 'a stopped agent must not keep the ps poll running');

    rt.agents.developer = agent();
    await collectProcesses();
    assert.ok(psCalls() > live, 'control: a running agent resumes the poll');
  } finally {
    await disposeRuntime(project.id);
  }
});

test('an agent command that mentions MCP is still classified as an agent', async () => {
  psOutput = `  PID  PPID     ELAPSED  %CPU   RSS COMMAND
999990     1       00:00   0.0  1000 /tools/bin/claude --agent-root
999991     1       00:00   0.0  1000 /tools/bin/codex --agent-root
999996 999990       00:00   0.0  1000 node control.js
999997 999991       00:00   0.0  1000 /tools/bin/claude -p --mcp-config '{"mcpServers":{"selfdrive":{"type":"http"}}}' --allowedTools mcp__selfdrive
`;
  const project = db.projects.create('proc-kind', mkdtempSync(join(tmpdir(), 'sd-processes-kind-')), settings as any);
  const rt = runtime(project.id) as any;
  try {
    rt.agents.developer = { ...agent(), pid: () => 999990 };
    rt.agents.manager = { ...agent(), pid: () => 999991 };
    await collectProcesses();

    delete rt.agents.developer;
    delete rt.agents.manager;
    await collectProcesses();

    const left = latestProcesses(project.id).left;
    assert.equal(left.find((p) => p.pid === 999996)?.kind, 'process', 'control: a plain leftover command stays a process');
    assert.equal(left.find((p) => p.pid === 999997)?.kind, 'agent', 'the agent binary wins over --mcp-config in its arguments');
  } finally {
    psOutput = '';
    await disposeRuntime(project.id);
  }
});

test('a reused pid follows the project that owns it', async () => {
  const projectA = db.projects.create('proc-owner-a', mkdtempSync(join(tmpdir(), 'sd-processes-owner-a-')), settings as any);
  const projectB = db.projects.create('proc-owner-b', mkdtempSync(join(tmpdir(), 'sd-processes-owner-b-')), settings as any);
  const startTime = Date.now();
  const age = () => new Date(600 + Math.floor((Date.now() - startTime) / 1000) * 1000).toISOString().slice(11, 19);
  const setPs = (rows: string[]) => (psOutput = ['  PID  PPID     ELAPSED  %CPU   RSS COMMAND', ...rows].join('\n'));
  const procAgent = (pid: number) => ({ ...agent(), pid: () => pid });
  const rtA = runtime(projectA.id) as any;
  const rtB = runtime(projectB.id) as any;
  try {
    rtA.agents.manager = procAgent(900001);
    rtB.agents.manager = procAgent(900002);
    setPs([
      `900001     1       ${age()}   0.0  1000 /tools/bin/claude --agent-root`,
      `900100 900001       ${age()}   0.0  1000 node reused-worker.js`,
      `900002     1       ${age()}   0.0  1000 /tools/bin/codex --agent-root`,
    ]);
    await collectProcesses();

    delete rtA.agents.manager;
    setPs([
      `900002     1       ${age()}   0.0  1000 /tools/bin/codex --agent-root`,
      `900100 900002       ${age()}   0.0  1000 node reused-worker.js`,
      `900200 900002       ${age()}   0.0  1000 node fresh-worker.js`,
    ]);
    await collectProcesses();

    delete rtB.agents.manager;
    setPs([
      `900100     1       ${age()}   0.0  1000 node reused-worker.js`,
      `900200     1       ${age()}   0.0  1000 node fresh-worker.js`,
    ]);
    await collectProcesses();

    const leftA = latestProcesses(projectA.id).left.map((p) => p.pid);
    const leftB = latestProcesses(projectB.id).left.map((p) => p.pid);
    assert.deepEqual(leftA, [], 'a reused pid is not left behind under its former project');
    assert.deepEqual(leftB.map((p) => p).sort((a, b) => a - b), [900100, 900200], 'control: the fresh pid and the reused pid belong to the current project');

    const persisted = JSON.parse(readFileSync(join(process.env.SELFDRIVE_HOME!, 'agent-processes.json'), 'utf8'));
    assert.equal(persisted['900100'].projectId, projectB.id, 'the corrected owner is persisted');
  } finally {
    psOutput = '';
    await disposeRuntime(projectA.id);
    await disposeRuntime(projectB.id);
  }
});
