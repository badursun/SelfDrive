import assert from 'node:assert/strict';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import util from 'node:util';
import { after, test } from 'node:test';
import type { ProjectSettings } from '../../server/types.ts';

type ExecResult = { stdout: string; stderr: string };
type CliCall = { file: string; args: readonly string[] };
type CliModule = typeof import('node:child_process');

const root = mkdtempSync(join(tmpdir(), 'sd-lsof-path-'));
const home = join(root, 'home');
const data = join(root, 'data');
const bin = join(root, 'bin');
const codex = join(home, '.codex');
const cwd = join(root, 'project');
const stateDb = join(codex, 'state_5.sqlite');
const rollout = join(codex, 'rollout-held.jsonl');
const lockDir = join(codex, 'thread-writer-locks');
const heldLock = join(lockDir, 'held-session.lock');
const fakeLsof = join(bin, 'lsof');
const saved: Record<string, string | undefined> = {
  HOME: process.env.HOME,
  SELFDRIVE_HOME: process.env.SELFDRIVE_HOME,
  SELFDRIVE_PORT: process.env.SELFDRIVE_PORT,
  PATH: process.env.PATH,
  LSOF_EXIT_ONE: process.env.LSOF_EXIT_ONE,
};

for (const dir of [home, data, bin, codex, lockDir, cwd]) mkdirSync(dir, { recursive: true });
process.env.HOME = home;
process.env.SELFDRIVE_HOME = data;
process.env.SELFDRIVE_PORT = '4391';
process.env.LSOF_EXIT_ONE = '0';
process.env.PATH = `${bin}${delimiter}${saved.PATH ?? ''}`;

writeFileSync(rollout, '{"type":"session_meta","payload":{"cwd":"project"}}\n');
writeFileSync(heldLock, 'held by another Codex app\n');
writeFileSync(
  fakeLsof,
  `#!/bin/sh
for arg in "$@"; do
  case "$arg" in
    *.lock) printf 'n%s\\n' "$arg" ;;
  esac
done
prev=''
for arg in "$@"; do
  if [ "$prev" = '-p' ]; then
    printf '%s\\n' "$arg" | tr ',' '\\n' | while IFS= read -r pid; do
      [ -n "$pid" ] && printf 'p%s\\nn*:4391\\n' "$pid"
    done
  fi
  prev="$arg"
done
[ "\${LSOF_EXIT_ONE:-0}" = '1' ] && exit 1
exit 0
`,
  { mode: 0o755 },
);
chmodSync(fakeLsof, 0o755);

const conn = new DatabaseSync(stateDb);
conn.exec(`CREATE TABLE threads (
  id TEXT PRIMARY KEY, name TEXT, title TEXT, first_user_message TEXT, preview TEXT,
  updated_at_ms INTEGER, updated_at INTEGER, archived INTEGER, originator TEXT, rollout_path TEXT,
  cwd TEXT, agent_role TEXT, source TEXT
)`);
const insertThread = conn.prepare(`INSERT INTO threads
  (id, name, title, first_user_message, preview, updated_at_ms, updated_at, archived, originator, rollout_path, cwd, agent_role, source)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
insertThread.run('held-session', 'Held', null, 'hello', 'still open', Date.now(), 0, 0, 'codex-tui', rollout, cwd, null, 'cli');
insertThread.run('free-session', 'Free', null, 'hello', 'closed', Date.now() - 1000, 0, 0, 'codex-tui', rollout, cwd, null, 'cli');
conn.close();

// Only external process boundaries are controlled. A PATH-resolved `lsof` really runs the fixture above;
// the production functions under test are imported unmodified.
const require = createRequire(import.meta.url);
const cp = require('node:child_process') as CliModule;
const realExecFile = cp.execFile;
const realExecFileSync = cp.execFileSync;
const realExecFileCallable: Function = realExecFile;
const realExecFileSyncCallable: Function = realExecFileSync;
const realRun = util.promisify(realExecFile) as (file: string, args: readonly string[], opts: unknown) => Promise<ExecResult>;
const calls: CliCall[] = [];
const absoluteMissing = () => Object.assign(new Error('ENOENT: /usr/sbin/lsof not found'), { code: 'ENOENT' });
const psOutput = `  PID  PPID     ELAPSED  %CPU   RSS COMMAND
999999     1       00:01   0.0  1000 /bin/fake-agent
999998 999999       00:01   0.0  1000 node child
`;

const customExecFile = async (file: string, args: readonly string[], opts: unknown): Promise<ExecResult> => {
  calls.push({ file, args });
  if (file === '/usr/sbin/lsof') throw absoluteMissing();
  if (file === '/bin/ps') return { stdout: psOutput, stderr: '' };
  return realRun(file, args, opts);
};
const fakeExecFile = (...args: unknown[]): unknown => {
  const file = String(args[0]);
  const callArgs = (args[1] ?? []) as readonly string[];
  calls.push({ file, args: callArgs });
  if (file === '/usr/sbin/lsof') {
    const err = absoluteMissing();
    const cb = args.find((a): a is (...cbArgs: unknown[]) => void => typeof a === 'function');
    if (cb) return cb(err, '', '');
    throw err;
  }
  if (file === '/bin/ps') {
    const cb = args.find((a): a is (...cbArgs: unknown[]) => void => typeof a === 'function');
    if (cb) return cb(null, psOutput, '');
    return undefined;
  }
  return Reflect.apply(realExecFileCallable, undefined, args);
};
Object.defineProperty(fakeExecFile, util.promisify.custom, { value: customExecFile });
const fakeExecFileSync = (file: string, args: readonly string[], opts: unknown): unknown => {
  calls.push({ file, args });
  if (file === '/usr/sbin/lsof') throw absoluteMissing();
  return Reflect.apply(realExecFileSyncCallable, undefined, [file, args, opts]);
};
Object.defineProperty(cp, 'execFile', { value: fakeExecFile, configurable: true, writable: true });
Object.defineProperty(cp, 'execFileSync', { value: fakeExecFileSync, configurable: true, writable: true });
syncBuiltinESMExports();

let disposeRuntime: ((id: string) => Promise<void>) | null = null;
let projectId: string | null = null;
after(async () => {
  try {
    if (disposeRuntime && projectId) await disposeRuntime(projectId);
  } finally {
    Object.defineProperty(cp, 'execFile', { value: realExecFile, configurable: true, writable: true });
    Object.defineProperty(cp, 'execFileSync', { value: realExecFileSync, configurable: true, writable: true });
    syncBuiltinESMExports();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(root, { recursive: true, force: true });
  }
});

const settings: ProjectSettings = {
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
  phaseAdvance: 'ask',
};

test('Linux resolves lsof through PATH for Codex locks and process ports', async () => {
  const { codexSessions } = await import('../../server/sessionList.ts');
  const db = await import('../../server/db.ts');
  const orchestrator = await import('../../server/orchestrator.ts');
  const processes = await import('../../server/processes.ts');
  disposeRuntime = orchestrator.disposeRuntime;

  const primary = codexSessions(cwd);
  assert.equal(primary.length, 2, 'control: both Codex state rows are visible');
  assert.equal(primary.find((s) => s.id === 'free-session')?.openElsewhere, false, 'control: a session without a lock file is not open elsewhere');

  process.env.LSOF_EXIT_ONE = '1';
  let fromLsofErrorStdout: ReturnType<typeof codexSessions>;
  try {
    fromLsofErrorStdout = codexSessions(cwd);
  } finally {
    process.env.LSOF_EXIT_ONE = '0';
  }

  const project = db.projects.create('lsof-probe', cwd, settings);
  projectId = project.id;
  const rt = orchestrator.runtime(project.id);
  const fakeAgent = {
    state: 'working',
    canSteer: true,
    approvals: new Map(),
    pid: () => 999999,
    send: async () => {},
    stop: async () => {},
    status: () => ({}),
  };
  Object.defineProperty(rt.agents, 'developer', { value: fakeAgent, enumerable: true, configurable: true, writable: true });
  await processes.collectProcesses();
  const rows = processes.latestProcesses(project.id);
  const child = rows.agents.flatMap((a) => a.processes).find((p) => p.pid === 999998);
  assert.ok(child, 'control: the ps tree and process collector are working');

  assert.deepEqual(
    {
      held: primary.find((s) => s.id === 'held-session')?.openElsewhere,
      heldFromLsofErrorStdout: fromLsofErrorStdout.find((s) => s.id === 'held-session')?.openElsewhere,
      ports: child.ports,
    },
    { held: true, heldFromLsofErrorStdout: true, ports: [4391] },
    'FAIL: a hard-coded /usr/sbin/lsof hid Codex lock warnings and process ports on Linux',
  );
  assert.ok(calls.some((c) => c.file === 'lsof'), 'PASS: lsof is resolved through PATH');
  assert.equal(calls.some((c) => c.file === '/usr/sbin/lsof'), false, 'PASS: the macOS-only absolute path is not used');

  console.log('PASS: Linux resolves lsof through PATH for Codex locks and process ports');
});
