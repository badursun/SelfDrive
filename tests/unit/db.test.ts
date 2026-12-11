import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';

// db.ts opens the database at import time, so this test owns its home.
const home = mkdtempSync(join(tmpdir(), 'sd-db-'));
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

after(() => rmSync(home, { recursive: true, force: true }));

const { projects, tasks, chat, globalSettings, history, kv } = await import('../../server/db.ts');

const project = projects.create('Probe', join(tmpdir(), 'sd-db-project'), {});

test('task creation refuses an unknown status', () => {
  const good = tasks.create(project.id, { title: 'valid', status: 'todo' }, 'probe');
  assert.equal(good.status, 'todo', 'valid status is still accepted');

  assert.throws(() => tasks.create(project.id, { title: 'invalid', status: 'bogus' }, 'probe'), /bad status/);
});

test('task creation refuses an unknown priority', () => {
  const good = tasks.create(project.id, { title: 'create priority probe', status: 'todo', priority: 'urgent' }, 'probe');
  assert.equal(good.priority, 'urgent', 'valid priority is still accepted');

  assert.throws(() => tasks.create(project.id, { title: 'invalid create priority', status: 'todo', priority: 'bogus' }, 'probe'), /bad priority/);
});

test('task update refuses an unknown priority', () => {
  const task = tasks.create(project.id, { title: 'priority probe', status: 'todo' }, 'probe');
  const good = tasks.update(task.id, { priority: 'high' }, 'probe');
  assert.equal(good?.priority, 'high', 'valid priority is still accepted');

  assert.throws(() => tasks.update(task.id, { priority: 'bogus' }, 'probe'), /bad priority/);
});

test('chat upsert keeps the supplied timestamp so updated items sort in time order', () => {
  const p = projects.create('Chat timestamps', join(tmpdir(), 'sd-db-chat-ts'), {} as any);
  const item = (id: string, text: string, ts: number) => ({ id, role: 'manager', kind: 'agent', text, ts, status: 'ok' }) as any;
  chat.upsert(p.id, item('updated-later', 'old', 100));
  chat.upsert(p.id, item('control', 'control', 150));
  chat.upsert(p.id, item('updated-later', 'new', 200));

  assert.deepEqual(
    chat.list(p.id, 'manager').map((x) => [x.id, x.text, x.ts]),
    [['control', 'control', 150], ['updated-later', 'new', 200]],
    'the re-upserted item must move to its new timestamp, not stay at its original position',
  );
});

test('legacy project settings receive a config for every agent role', () => {
  const full = projects.create('Full settings', join(tmpdir(), 'sd-db-full'), {
    agents: {
      manager: { adapter: 'claude', model: 'm', effort: 'high', permission: 'plan' },
      developer: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
      auditor: { adapter: 'codex', model: null, effort: null, permission: 'read-only' },
    },
  } as any);
  assert.equal(projects.get(full.id)!.settings.agents.manager.adapter, 'claude', 'complete settings must survive');

  const legacy = projects.create('Legacy settings', join(tmpdir(), 'sd-db-legacy'), {} as any);
  const loaded = projects.get(legacy.id)!;
  for (const role of ['manager', 'developer', 'auditor'] as const) {
    assert.ok(loaded.settings.agents[role], `${role} config must be filled`);
    assert.ok(loaded.settings.agents[role].adapter, `${role} config must have an adapter`);
  }
});

test('removing a project clears picked session keys as well as keys ending in its id', () => {
  const p = projects.create('KV cleanup', join(tmpdir(), 'sd-db-kv-cleanup'), {} as any);
  const pointsKey = `points:${p.id}`;
  const pickedKey = `picked:${p.id}:manager`;
  kv.set(pointsKey, [{ taskId: 1 }]);
  kv.set(pickedKey, 'stale-session');
  assert.equal(kv.get(pickedKey), 'stale-session', 'control: picked session was stored');

  projects.remove(p.id);

  assert.equal(kv.get(pointsKey), null, 'control: a key ending with the project id is cleared');
  assert.equal(kv.get(pickedKey), null, 'a picked session key belongs to the removed project too');
});

test('malformed global settings fall back to defaults instead of crashing', () => {
  const raw = new DatabaseSync(join(home, 'selfdrive.db'));
  const put = (value: string) => raw.prepare(`INSERT INTO kv (key, value) VALUES ('global', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(value);
  try {
    put(JSON.stringify({ uiLanguage: 'tr', caffeinate: 'always' }));
    assert.equal(globalSettings.storedUiLanguage(), 'tr', 'control: a valid row still supplies its stored language');
    assert.equal(globalSettings.get().caffeinate, 'always', 'control: a valid row still supplies its stored setting');

    put('{"uiLanguage":');
    assert.equal(globalSettings.storedUiLanguage(), null, 'a corrupt row must not crash the status endpoint');
    const fallback = globalSettings.get();
    assert.equal(fallback.uiLanguage, 'en', 'a corrupt row must produce default settings');
    assert.equal(fallback.caffeinate, 'running', 'a corrupt row must not keep a partial setting');
    assert.equal(fallback.watchdog.enabled, true, 'a corrupt row must keep the watchdog default');

    put('[]');
    assert.equal(globalSettings.storedUiLanguage(), null, 'a non-object row is treated as no settings');
    assert.equal(globalSettings.get().report.time, '08:00', 'a non-object row must produce the daily-report default');
  } finally {
    raw.close();
  }
});
test('done tasks closed before ticking get their checklist ticked from the accepted verdict, once', async () => {
  const db = await import('../../server/db.ts');
  const { tickCriteria } = await import('../../server/verify.ts');
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const p = db.projects.create('backfill-ticks', mkdtempSync(`${tmpdir()}/sd-bf-`), (db as any).projects.list()[0]?.settings ?? ({} as any));
  const mk = (status: any, description: string) => db.tasks.create(p.id, { title: 't', description, status }, 'manager');
  const accepted = mk('done', '- [ ] A\n- [ ] B');
  const byHand = mk('done', '- [x] A\n- [ ] B');
  const noVerdict = mk('done', '- [ ] A');
  const open = mk('review', '- [ ] A');
  for (const t of [accepted, byHand, open])
    db.evidence.add(p.id, { taskId: t.id, kind: 'verdict', by: 'auditor', data: { verdict: 'pass', summary: '', criteria: [{ item: 'A', ok: true }, { item: 'B', ok: false }] } });
  assert.equal(db.backfillCriteriaTicks(tickCriteria) >= 1, true);
  assert.equal(db.tasks.get(accepted.id)!.description, '- [x] A\n- [ ] B', 'verdict results, unmet stays open');
  assert.equal(db.tasks.get(byHand.id)!.description, '- [x] A\n- [ ] B', 'a hand-ticked list is left alone');
  assert.equal(db.tasks.get(noVerdict.id)!.description, '- [ ] A', 'no accepted verdict, nothing to go on');
  assert.equal(db.tasks.get(open.id)!.description, '- [ ] A', 'only done tasks');
  db.tasks.update(accepted.id, { description: '- [ ] A\n- [ ] B' });
  assert.equal(db.backfillCriteriaTicks(tickCriteria), 0, 'runs once per database');
});

test('board mutations roll back if their history cannot be recorded', () => {
  const task = tasks.create(project.id, { title: 'atomic transition' }, 'probe');
  const raw = new DatabaseSync(join(home, 'selfdrive.db'));
  try {
    raw.exec(`CREATE TRIGGER reject_board_history BEFORE INSERT ON task_history
      WHEN NEW.task_id = ${task.id} AND NEW.kind IN ('edited', 'deleted')
      BEGIN SELECT RAISE(ABORT, 'history write failed'); END`);
    assert.throws(() => tasks.update(task.id, { status: 'doing', title: 'renamed' }, 'probe'), /history write failed/);
    assert.deepEqual(tasks.get(task.id), task);
    assert.equal(history.since(project.id, 0, 100, task.id).some((item) => item.kind === 'status'), false);
    assert.throws(() => tasks.remove(task.id, 'probe'), /history write failed/);
    assert.deepEqual(tasks.get(task.id), task);
  } finally {
    raw.exec('DROP TRIGGER IF EXISTS reject_board_history');
    raw.close();
  }
  assert.equal(tasks.update(task.id, { status: 'doing' }, 'probe')?.status, 'doing');
  assert.ok(history.since(project.id, 0, 100, task.id).some((item) => item.kind === 'status' && item.to === 'doing'));
});
