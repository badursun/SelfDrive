import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

test('a replaced caffeinate process is not cleared by the old process exit', () => {
  // Module mocking is experimental in Node 24 and unavailable in the normal test process;
  // a bounded child runs the real module with only the OS/platform and spawn boundaries mocked.
  const script = `
    import assert from 'node:assert/strict';
    import { EventEmitter } from 'node:events';
    import { mkdtempSync } from 'node:fs';
    import * as childProcess from 'node:child_process';
    import * as os from 'node:os';
    import { tmpdir } from 'node:os';
    import { join } from 'node:path';
    import { mock } from 'node:test';

    process.env.SELFDRIVE_HOME = mkdtempSync(join(tmpdir(), 'sd-caffeinate-child-'));
    process.env.SELFDRIVE_PORT = '4391';
    // node:os constants is read-only in Node 24: leave it out of the mock rather than redefine it
    const { constants: _osConstants, ...osExports } = os;
    mock.module('node:os', { namedExports: { ...osExports, platform: () => 'darwin' } });

    class FakeChild extends EventEmitter {
      constructor(args) { super(); this.args = args; this.kills = 0; this.exitCode = null; this.signalCode = null; this.pid = 40000 + Math.floor(Math.random() * 1000); }
      kill() { this.kills++; return true; }
    }
    const children = [];
    mock.module('node:child_process', {
      namedExports: {
        ...childProcess,
        spawn: (cmd, args) => {
          const c = new FakeChild([cmd, ...args]);
          children.push(c);
          return c;
        },
      },
    });

    try {
      const db = await import(process.env.SD_DB_URL);
      const caffeinate = await import(process.env.SD_CAFF_URL);
      const settings = () => ({
        caffeinate: 'always', caffeinateDisplay: false, autoResume: false,
        language: 'English', uiLanguage: 'en',
        watchdog: { enabled: false, toolWarnMin: 20, toolAlertMin: 45, autoKillMin: 90, memoryPause: false },
        report: { enabled: false, time: '08:00' },
      });

      db.globalSettings.set(settings());
      caffeinate.updateCaffeinate();
      assert.equal(children.length, 1, 'harness: first caffeinate process spawned');
      assert.deepEqual(children[0].args, ['/usr/bin/caffeinate', '-is', '-w', String(process.pid)]);
      assert.equal(caffeinate.caffeinated(), true, 'harness: caffeinate is active');

      db.globalSettings.set({ ...settings(), caffeinateDisplay: true });
      caffeinate.updateCaffeinate();
      assert.equal(children.length, 2, 'harness: flag change spawns a replacement');
      assert.equal(children[0].kills, 1, 'harness: old process was stopped');
      assert.equal(caffeinate.caffeinated(), true, 'FAIL: replacement was not active after the flag change');

      children[0].emit('exit', 0, 'SIGTERM');
      assert.equal(caffeinate.caffeinated(), true, 'FAIL: old child exit cleared the active replacement');
      console.log('PASS: old child exit leaves the replacement active');

      children[1].emit('exit', 0, null);
      assert.equal(caffeinate.caffeinated(), false, 'FAIL: active child exit did not report stopped');
    } catch (e) {
      console.error(e.message);
      process.exit(1);
    }
    process.exit(0);
  `;
  const out = execFileSync(process.execPath, ['--experimental-test-module-mocks', '--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      SD_DB_URL: new URL('../../server/db.ts', import.meta.url).href,
      SD_CAFF_URL: new URL('../../server/caffeinate.ts', import.meta.url).href,
    },
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.match(out, /PASS: old child exit leaves the replacement active/);
});
