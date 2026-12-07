import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const cli = join(root, 'scripts', 'selfdrive-cli.sh');

test('selfdrive rollback chooses the newest previous version numerically', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'sd-rollback-order-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));

  const rollbackTo = (versions: string[], current: string) => {
    const home = join(base, `case-${versions.join('_').replace(/[^A-Za-z0-9_-]/g, '-')}`);
    const app = join(home, 'app');
    mkdirSync(app, { recursive: true });
    for (const v of versions) mkdirSync(join(app, v));
    symlinkSync(join(app, current), join(app, 'current'));
    writeFileSync(join(home, 'install.env'), `SD_HOME=${home}\nPORT=1881\nSERVICE=none\nRUN_USER=test\n`);
    const r = spawnSync('sh', [cli, 'rollback', '--no-restart'], {
      cwd: root,
      env: { ...process.env, SELFDRIVE_HOME: home },
      encoding: 'utf8',
      timeout: 30_000,
    });
    assert.equal(r.status, 0, `rollback failed: ${r.stdout ?? ''}${r.stderr ?? ''}`);
    return readlinkSync(join(app, 'current'));
  };

  const controlVersions = ['0.2.6-old', '0.2.7-prev', '0.2.8-current'];
  assert.equal(
    rollbackTo(controlVersions, '0.2.8-current'),
    join(base, `case-${controlVersions.join('_').replace(/[^A-Za-z0-9_-]/g, '-')}`, 'app', '0.2.7-prev'),
    'control: single-digit versions roll back one release',
  );

  const targetVersions = ['0.2.9-old', '0.2.10-prev', '0.2.11-current'];
  assert.equal(
    rollbackTo(targetVersions, '0.2.11-current'),
    join(base, `case-${targetVersions.join('_').replace(/[^A-Za-z0-9_-]/g, '-')}`, 'app', '0.2.10-prev'),
    'rollback must choose the newest previous version across a 9/10 boundary',
  );
});
