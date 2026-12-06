import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import * as util from 'node:util';

const originalHome = process.env.SELFDRIVE_HOME;
const originalPort = process.env.SELFDRIVE_PORT;
const home = mkdtempSync(join(tmpdir(), 'sd-tools-spawn-close-'));
const fakeBin = join(home, 'node-bin');
mkdirSync(fakeBin, { recursive: true });
writeFileSync(join(fakeBin, 'npm'), '');
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

const execPath = Object.getOwnPropertyDescriptor(process, 'execPath')!;
Object.defineProperty(process, 'execPath', { value: join(fakeBin, 'node'), configurable: true });

const require = createRequire(import.meta.url);
const cp: Record<string, unknown> = require('node:child_process');
const originalSpawn = Reflect.get(cp, 'spawn');
const originalExecFile = Reflect.get(cp, 'execFile');

let spawnArgs: string[] = [];
let failFirstSpawn = false;
const immediate = () => new Promise<void>((resolve) => setImmediate(resolve));

const fakeExec = Object.assign(
  (...args: unknown[]) => {
    const cb = args.at(-1);
    if (typeof cb === 'function') (cb as (...values: unknown[]) => void)(null, '{}', '');
  },
  { [util.promisify.custom]: async () => ({ stdout: '{}', stderr: '' }) },
);

const fakeSpawn = (_command: string, args: string[]) => {
  const nth = spawnArgs.push(args.join(' '));
  const child = Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    kill: () => true,
    killed: false,
  });
  setImmediate(() => {
    if (failFirstSpawn && nth === 1) {
      const error = Object.assign(new Error('spawn npm ENOENT'), { code: 'ENOENT' });
      child.emit('error', error);
      child.emit('close', -2);
    } else {
      child.emit('close', 0);
    }
  });
  return child;
};

Reflect.set(cp, 'execFile', fakeExec);
Reflect.set(cp, 'spawn', fakeSpawn);
syncBuiltinESMExports();

const { runTool } = await import('../../server/tools.ts');

const settle = async (job: { state: string }) => {
  for (let i = 0; i < 100 && job.state === 'running'; i++) await immediate();
  for (let i = 0; i < 5; i++) await immediate();
};

after(() => {
  Reflect.set(cp, 'spawn', originalSpawn);
  Reflect.set(cp, 'execFile', originalExecFile);
  syncBuiltinESMExports();
  Object.defineProperty(process, 'execPath', execPath);
  if (originalHome === undefined) delete process.env.SELFDRIVE_HOME;
  else process.env.SELFDRIVE_HOME = originalHome;
  if (originalPort === undefined) delete process.env.SELFDRIVE_PORT;
  else process.env.SELFDRIVE_PORT = originalPort;
  rmSync(home, { recursive: true, force: true });
});

test('a spawn error settles the whole multi-step tool job before close starts another npm step', async () => {
  // Control: a healthy two-step opencode install runs both the legacy-uninstall and install steps.
  let done = 0;
  const control = runTool('opencode', 'install', () => done++);
  await settle(control);
  assert.equal(control.state, 'ok', 'control: a healthy multi-step install finishes ok');
  assert.equal(done, 1, 'control: a healthy install calls onDone once');
  assert.equal(spawnArgs.length, 2, 'control: both npm steps ran');

  // Target: Node emits `error` and then `close` when npm cannot be spawned. The first step has a
  // successor, so the unguarded close handler must not start it after the job is already settled.
  spawnArgs = [];
  failFirstSpawn = true;
  done = 0;
  const target = runTool('opencode', 'install', () => done++);
  await settle(target);
  assert.equal(target.state, 'error', 'control: the spawn failure remains the job outcome');
  assert.match(target.error ?? '', /ENOENT/, 'control: the original spawn cause is kept');
  assert.equal(done, 1, 'control: the completion callback remains settled once');
  assert.equal(spawnArgs.length, 1, 'FAIL: close started the next npm step after the spawn error settled the job');

  // Secondary branch: a spawn failure on the only step of an uninstall still settles the job.
  spawnArgs = [];
  let uninstallDone = 0;
  const uninstall = runTool('codex', 'uninstall', () => uninstallDone++);
  await settle(uninstall);
  assert.equal(uninstall.state, 'error', 'control: a single-step spawn failure finishes as an error');
  assert.equal(uninstallDone, 1, 'control: a single-step spawn failure calls onDone once');
  assert.equal(spawnArgs.length, 1, 'control: a single-step uninstall starts exactly one npm process');
});
