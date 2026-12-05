import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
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
const fake: any = (file: string, args: any, opts: any, cb: any) => {
  calls.push(file);
  cb?.(null, '', '');
};
fake[util.promisify.custom] = async (file: string) => {
  calls.push(file);
  return { stdout: '', stderr: '' };
};
cp.execFile = fake;
syncBuiltinESMExports();

const db = await import('../../server/db.ts');
const { runtime, disposeRuntime } = await import('../../server/orchestrator.ts');
const { collectProcesses } = await import('../../server/processes.ts');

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
