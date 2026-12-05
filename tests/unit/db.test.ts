import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

// db.ts opens the database at import time, so this test owns its home.
const home = mkdtempSync(join(tmpdir(), 'sd-db-'));
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

after(() => rmSync(home, { recursive: true, force: true }));

const { projects, tasks } = await import('../../server/db.ts');

const project = projects.create('Probe', join(tmpdir(), 'sd-db-project'), {});

test('task creation refuses an unknown status', () => {
  const good = tasks.create(project.id, { title: 'valid', status: 'todo' }, 'probe');
  assert.equal(good.status, 'todo', 'valid status is still accepted');

  assert.throws(() => tasks.create(project.id, { title: 'invalid', status: 'bogus' }, 'probe'), /bad status/);
});

test('task update refuses an unknown priority', () => {
  const task = tasks.create(project.id, { title: 'priority probe', status: 'todo' }, 'probe');
  const good = tasks.update(task.id, { priority: 'high' }, 'probe');
  assert.equal(good?.priority, 'high', 'valid priority is still accepted');

  assert.throws(() => tasks.update(task.id, { priority: 'bogus' }, 'probe'), /bad priority/);
});