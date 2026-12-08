import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { signalChild } from '../../server/childSignal.ts';

test('a child whose spawn failed is not signalled (kill would reach pid 0, the whole process group)', async () => {
  let hit = 0;
  const onTerm = () => hit++;
  // Keep a stray SIGTERM from ending the test run; it is what this test guards against.
  process.on('SIGTERM', onTerm);
  try {
    const child = spawn('/bin/sh', ['-c', 'exit 0'], { cwd: '/nonexistent-selfdrive-test-dir' });
    const failed = new Promise((r) => child.once('error', r));
    assert.equal(child.pid, undefined, 'setup: the spawn fails, so there is no pid yet');
    assert.equal(signalChild(child), false, 'no signal is sent to a child without a pid');
    await failed;
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(hit, 0, 'this process (and its group) must not receive SIGTERM');

    const live = spawn('/bin/sh', ['-c', 'sleep 30']);
    await new Promise((r) => live.once('spawn', r));
    const exited = new Promise<NodeJS.Signals | null>((r) => live.once('exit', (_c, s) => r(s)));
    assert.equal(signalChild(live), true, 'control: a running child is signalled');
    assert.equal(await exited, 'SIGTERM');
    assert.equal(signalChild(live), false, 'an exited child is not signalled again');
  } finally {
    process.off('SIGTERM', onTerm);
  }
});
