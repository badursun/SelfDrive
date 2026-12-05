import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// db.ts opens the database at import time, so this test owns its home.
const home = mkdtempSync(join(tmpdir(), 'sd-db-'));
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

const { projects, tasks } = await import('../../server/db.ts');

const project = projects.create('Probe', join(tmpdir(), 'sd-db-project'), {});

test('task creation refuses an unknown status', (t) => {
  t.after(() => rmSync(home, { recursive: true, force: true }));

  const good = tasks.create(project.id, { title: 'valid', status: 'todo' }, 'probe');
  assert.equal(good.status, 'todo', 'valid status is still accepted');

  assert.throws(() => tasks.create(project.id, { title: 'invalid', status: 'bogus' }, 'probe'), /bad status/);
});
