import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('caffeinate spawn failure leaves the daemon alive and inactive', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'sd-caff-error-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const script = `
    import assert from 'node:assert/strict';
    import * as childProcess from 'node:child_process';
    import * as os from 'node:os';
    import { join } from 'node:path';
    import { mock } from 'node:test';

    const { constants: _osConstants, ...osExports } = os;
    mock.module('node:os', { namedExports: { ...osExports, platform: () => 'darwin' } });
    let fail = false;
    let finished;
    mock.module('node:child_process', {
      namedExports: {
        ...childProcess,
        spawn: (cmd, args, options) => {
          assert.equal(cmd, '/usr/bin/caffeinate');
          const child = fail
            ? childProcess.spawn(join(process.env.SELFDRIVE_HOME, 'missing-caffeinate'), [], options)
            : childProcess.spawn(process.execPath, ['-e', ''], options);
          finished = new Promise((resolve) => child.once('close', resolve));
          return child;
        },
      },
    });
    const db = await import(process.env.SD_DB_URL);
    const { updateCaffeinate, caffeinated } = await import(process.env.SD_CAFF_URL);
    db.globalSettings.set({ ...db.globalSettings.get(), caffeinate: 'always' });
    updateCaffeinate();
    assert.equal(caffeinated(), true);
    assert.equal(await finished, 0);
    assert.equal(caffeinated(), false);
    console.log('PASS: control child starts and exits normally');

    fail = true;
    updateCaffeinate();
    await finished;
    assert.equal(caffeinated(), false, 'failed spawn must not remain active');
    console.log('PASS: spawn failure leaves the daemon alive and inactive');
  `;
  const result = spawnSync(process.execPath, ['--experimental-test-module-mocks', '--import', 'tsx', '--input-type=module', '-e', script], {
    env: {
      ...process.env,
      SELFDRIVE_HOME: home,
      SELFDRIVE_PORT: '4391',
      SD_DB_URL: new URL('../../server/db.ts', import.meta.url).href,
      SD_CAFF_URL: new URL('../../server/caffeinate.ts', import.meta.url).href,
    },
    encoding: 'utf8',
    timeout: 15_000,
  });
  assert.ifError(result.error);
  assert.match(result.stdout, /PASS: control child starts and exits normally/, result.stderr);
  assert.equal(result.status, 0, `caffeinate spawn failure must not terminate the daemon:\n${result.stderr}`);
  assert.match(result.stdout, /PASS: spawn failure leaves the daemon alive and inactive/);
});
