import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as db from '../../server/db.ts';

test('a project moves to another machine with its board, comments, chat and checkpoints; task numbers stay', () => {
  const p = db.projects.create('Move me', mkdtempSync(join(tmpdir(), 'sd-src-')), { agents: {} } as any);
  db.projects.setRunning(p.id, true);
  const a = db.tasks.create(p.id, { title: 'first', description: 'desc' }, 'user');
  const b = db.tasks.create(p.id, { title: 'second', status: 'in_progress' }, 'manager');
  db.tasks.comment(b.id, 'manager', 'look at #' + a.id);
  db.history.add(p.id, a.id, 'first', 'created', 'user');
  db.chat.upsert(p.id, { id: 'msg-1', role: 'manager', kind: 'user', text: 'hello', ts: 1 } as any);
  db.messages.add(p.id, { sender: 'user', recipient: 'manager', kind: 'user', text: 'pending one' });
  db.kv.set(`points:${p.id}`, [{ sha: 'abc' }]);
  db.events.add(p.id, 'project', 'something happened');

  const bundle = JSON.parse(JSON.stringify(db.exportProject(p.id))) as db.ProjectBundle; // as it travels
  db.projects.remove(p.id); // the other machine does not have it
  db.kv.set(`points:${p.id}`, null);

  const dest = mkdtempSync(join(tmpdir(), 'sd-dst-'));
  assert.equal(db.importProject(bundle, dest), p.id);
  const q = db.projects.get(p.id)!;
  assert.equal(q.path, dest);
  assert.equal(q.running, false, 'arrives stopped');
  const tasks = db.tasks.list(p.id);
  assert.deepEqual(tasks.map((t) => [t.id, t.title]), [[a.id, 'first'], [b.id, 'second']]);
  assert.equal(tasks[1].status, 'in_progress');
  assert.deepEqual(db.tasks.comments(b.id).map((c) => c.text), ['look at #' + a.id]);
  assert.deepEqual(db.chat.list(p.id, 'manager').map((c) => c.text), ['hello']);
  assert.equal(db.messages.pending(p.id, 'manager').length, 1);
  assert.deepEqual(db.kv.get(`points:${p.id}`), [{ sha: 'abc' }]);
  assert.ok(db.events.list(p.id).some((e) => e.text === 'something happened'));

  // importing it again would clash: refused, and nothing half-written
  assert.throws(() => db.importProject(bundle, dest), /already exists/);
  const other = JSON.parse(JSON.stringify({ ...bundle, project: { ...bundle.project, id: 'other01' } }));
  assert.throws(() => db.importProject(other, dest), /tasks id \d+ is already used/);
  assert.equal(db.projects.get('other01'), null, 'rolled back');
});
