import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { Item, Thread } from '../../server/mail.ts';

// This test owns its local API files and a fake peer endpoint, so it must import the production modules late.
const home = mkdtempSync(join(tmpdir(), 'sd-mail-'));
mkdirSync(home, { recursive: true });
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

const projectId = 'proj';
const peerId = 'peer';

let mirror: { thread: any; items: any[] } | null = null;
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    mirror = JSON.parse(body);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const addr = server.address();
assert.ok(addr && typeof addr !== 'string');
const port = addr.port;

writeFileSync(join(home, 'node.json'), JSON.stringify({ id: 'local', name: 'Local', enabled: false, publicUrl: null }));
writeFileSync(
  join(home, 'peers.json'),
  JSON.stringify([
    {
      id: peerId,
      name: 'Peer',
      url: `http://127.0.0.1:${port}`,
      via: 'local',
      token: 'peer-token-1234567890',
      grant: createHash('sha256').update('token').digest('hex'),
      addedAt: 0,
    },
  ]),
);

const { write, receive, thread, threads, branchEvent, onDeliver, counts } = await import('../../server/mail.ts');
const { saveLinks } = await import('../../server/shared.ts');
saveLinks(projectId, [
  {
    id: 'link',
    peerId,
    peerName: 'Peer',
    peerProjectId: projectId,
    peerProjectName: 'Proj',
    main: 'here',
    remote: null,
    createdAt: 0,
  },
]);

const base = (id: string, status: 'open' | 'closed') => ({
  id,
  projectId,
  peerId,
  subject: 'Thread',
  status,
  waitingOn: null,
  openedNode: peerId,
  openedName: 'Peer',
  openedRole: 'user',
  branch: null,
  createdAt: 100,
  updatedAt: 100,
  closedAt: status === 'closed' ? 150 : null,
  closedBy: status === 'closed' ? 'Peer · user' : null,
});
const item = (id: string, threadId: string, kind: string, ts: number) => ({
  id,
  threadId,
  fromNode: peerId,
  fromName: 'Peer',
  fromRole: 'user',
  toRole: 'manager',
  kind,
  text: kind,
  ts,
});

test('a write into a closed thread reopens it on both machines', async (t) => {
  t.after(() => new Promise<void>((r) => server.close(() => r())));

  // Control: an explicit reopen item already works through receive().
  const controlId = 'control-thread';
  receive(projectId, peerId, base(controlId, 'closed'), [item('c1', controlId, 'close', 150)]);
  assert.equal(thread(controlId)?.status, 'closed');
  receive(projectId, peerId, base(controlId, 'open'), [item('c2', controlId, 'reopen', 200)]);
  assert.equal(thread(controlId)?.status, 'open');

  const targetId = 'target-thread';
  receive(projectId, peerId, base(targetId, 'closed'), [item('t1', targetId, 'close', 150)]);
  assert.equal(thread(targetId)?.status, 'closed');

  const written = await write(projectId, { from: 'user', toRole: 'manager', kind: 'message', text: 'hello', threadId: targetId });
  assert.equal(written.thread.status, 'open');
  assert.equal(thread(targetId)?.status, 'open');
  assert.ok(mirror, 'peer should receive the mirror');
  assert.ok(mirror.items.some((i) => i.kind === 'reopen'), 'the implicit reopen must be a mirrored item');

  // The peer has its own database: remove only the items just written here so receive() does not treat them as duplicates.
  const peerDb = new DatabaseSync(join(home, 'selfdrive.db'));
  for (const it of mirror.items) peerDb.prepare('DELETE FROM mail_items WHERE id = ?').run(it.id);
  peerDb.close();

  // Re-create the peer's older closed state, then apply exactly the captured mirror.
  // The peer has its own thread row too: without clearing the local copy, this old close would be a stale retry.
  const peerDbReset = new DatabaseSync(join(home, 'selfdrive.db'));
  peerDbReset.prepare('DELETE FROM mail_threads WHERE id = ?').run(targetId);
  peerDbReset.close();
  receive(projectId, peerId, base(targetId, 'closed'), [item('t3', targetId, 'close', 300)]);
  assert.equal(thread(targetId)?.status, 'closed');
  receive(projectId, peerId, mirror.thread, mirror.items);
  assert.equal(thread(targetId)?.status, 'open', 'the mirrored write must reopen the peer thread');
});

test('a duplicated item id in one mirror is delivered only once', () => {
  const delivered: string[] = [];
  onDeliver((_projectId, _thread, it) => delivered.push(it.id));
  try {
    const id = 'duplicate-thread';
    receive(projectId, peerId, base(id, 'open'), [item('dup1', id, 401), item('dup1', id, 401)]);
    assert.deepEqual(delivered, ['dup1'], 'a known id must be ignored within the same mirror batch');
  } finally {
    onDeliver(null);
  }
});

test('an FYI note does not discharge an unanswered request', async () => {
  // The peer asks this machine to do something: this machine owes the answer.
  receive(projectId, peerId, base('fyi-thread', 'open'), [item('fyi-req', 'fyi-thread', 'request', 100)]);
  assert.equal(thread('fyi-thread')?.waitingOn, 'local', 'the peer asked us: this machine owes the answer');
  assert.equal(counts(projectId).waitingHere, 1, 'one request is waiting on this machine');

  // An FYI note is not an answer: the request is still unanswered, so the debt must survive it.
  await write(projectId, { from: 'user', toRole: 'manager', kind: 'message', text: 'ack, looking into it', threadId: 'fyi-thread' });
  assert.equal(thread('fyi-thread')?.waitingOn, 'local', 'an FYI note must not discharge the request');
  assert.equal(counts(projectId).waitingHere, 1, 'the outstanding request must still be counted');

  // A real reply discharges it.
  await write(projectId, { from: 'user', toRole: 'manager', kind: 'reply', text: 'done', threadId: 'fyi-thread' });
  assert.equal(thread('fyi-thread')?.waitingOn, null, 'a reply discharges the request');
  assert.equal(counts(projectId).waitingHere, 0, 'nothing is waiting on this machine any more');
});

test('a branch prune after merge stays in the closed branch thread', async () => {
  const branch = 'sd/laptop/pruned';
  const settle = async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve();
    await new Promise((r) => setImmediate(r));
  };

  await branchEvent(projectId, branch, 'merged into main', true, null);
  await settle();
  await branchEvent(projectId, branch, 'branch deleted', false, null);
  await settle();

  const open = threads(projectId).filter((t) => t.branch === branch);
  const closed = threads(projectId, { closed: true }).filter((t) => t.branch === branch);
  assert.equal(open.length, 0, 'a merged then pruned branch must not open a second thread');
  assert.equal(closed.length, 1, 'the original closed thread must remain');
  const items = thread(closed[0].id)?.items ?? [];
  assert.match(items.map((i) => i.text).join('\n'), /branch deleted/i, 'the closed thread must record the prune');
});

test('an overlong shared mail is refused instead of silently truncated', async () => {
  await assert.rejects(
    write(projectId, { from: 'manager', toRole: 'developer', kind: 'message', subject: 'long', text: 'x'.repeat(9000) }),
    /8000|uzun/i,
  );
  const ok = await write(projectId, { from: 'manager', toRole: 'developer', kind: 'message', subject: 'short', text: 'y'.repeat(100) });
  assert.equal(ok.item.text.length, 100, 'a normal mail keeps its full text');
  assert.equal(thread(ok.thread.id)?.items.at(-1)?.text.length, 100, 'the stored item keeps its full text');
});

test('a mirror with more than 200 items is stored in full', async () => {
  // The sender marks the whole batch sent on a 2xx; a receiver that cuts the batch loses the tail for good.
  const w = await write(projectId, { from: 'manager', toRole: 'developer', kind: 'message', subject: 'cap', text: 'start' });
  const stamp = Date.now();
  const items = Array.from({ length: 201 }, (_, i) => ({
    id: `cap-${stamp}-${i}`,
    threadId: w.thread.id,
    fromNode: peerId,
    fromName: 'Peer',
    fromRole: 'manager',
    toRole: 'developer',
    kind: 'message',
    text: `m${i}`,
    ts: Date.now() + i,
  }));
  receive(projectId, peerId, w.thread, items as any);
  const t = thread(w.thread.id);
  assert.ok(t?.items.some((i) => i.id === `cap-${stamp}-200`), 'the last item of a 201-item mirror must not be cut');
});

test('a mirror keeps an existing thread title but adopts a new thread title', async () => {
  const stamp = Date.now();
  const local = await write(projectId, {
    from: 'user',
    toRole: 'manager',
    kind: 'message',
    subject: 'Local subject',
    branch: 'sd/local/original',
    text: 'local message',
  });
  const existingId = local.thread.id;
  receive(
    projectId,
    peerId,
    { ...base(existingId, 'open'), subject: 'Peer subject', branch: 'sd/peer/renamed', updatedAt: stamp + 1 },
    [item(`subject-${stamp}`, existingId, 'message', stamp + 2)],
  );
  assert.equal(thread(existingId)?.subject, 'Local subject', 'a peer mirror must not rename an existing thread');
  assert.equal(thread(existingId)?.branch, 'sd/local/original', 'a peer mirror must not re-point an existing thread');

  const newId = `new-thread-${stamp}`;
  receive(
    projectId,
    peerId,
    { ...base(newId, 'open'), subject: 'Peer new subject', branch: 'sd/peer/new', updatedAt: stamp + 3 },
    [item(`new-${stamp}`, newId, 'message', stamp + 4)],
  );
  assert.equal(thread(newId)?.subject, 'Peer new subject', 'control: a thread we do not have takes the peer subject');
  assert.equal(thread(newId)?.branch, 'sd/peer/new', 'control: a thread we do not have takes the peer branch');
});

test('a mirrored item keeps its full text instead of cutting it', () => {
  const stamp = Date.now();
  const controlId = `short-mirror-${stamp}`;
  receive(projectId, peerId, base(controlId, 'open'), [item('short-mirror-item', controlId, 'message', stamp)]);
  assert.equal(thread(controlId)?.items.at(-1)?.text, 'message', 'control: a short mirrored item is stored as sent');

  const id = `overlong-mirror-${stamp}`;
  const long = 'x'.repeat(9000);
  receive(projectId, peerId, base(id, 'open'), [{ ...item('overlong-mirror-item', id, 'message', stamp + 1), text: long }]);
  assert.equal(thread(id)?.items.at(-1)?.text.length, 9000, 'the mirrored item must not be truncated to the write-side limit');
  assert.equal(thread(id)?.items.at(-1)?.text, long, 'all mirrored text must survive the 2xx that marks the batch sent');
});

test('a replayed stale close does not undo a newer mirrored reopen', () => {
  const stamp = Date.now();
  const controlId = `stale-close-control-${stamp}`;
  const targetId = `stale-close-target-${stamp}`;

  receive(projectId, peerId, base(controlId, 'open'), [item(`${controlId}-m`, controlId, 'message', 100)]);
  receive(projectId, peerId, base(controlId, 'open'), [item(`${controlId}-r`, controlId, 'reopen', 200)]);
  receive(projectId, peerId, base(controlId, 'closed'), [item(`${controlId}-c`, controlId, 'close', 250)]);
  assert.equal(thread(controlId)?.status, 'closed', 'control: a newer close still closes the thread');

  receive(projectId, peerId, base(targetId, 'open'), [item(`${targetId}-m`, targetId, 'message', 100)]);
  receive(projectId, peerId, base(targetId, 'open'), [item(`${targetId}-r`, targetId, 'reopen', 200)]);
  receive(projectId, peerId, base(targetId, 'closed'), [item(`${targetId}-c`, targetId, 'close', 150)]);
  assert.equal(thread(targetId)?.status, 'open', 'a replayed older close must not undo the newer reopen');
  assert.ok(thread(targetId)?.items.some((i) => i.id === `${targetId}-c`), 'the stale item is still kept as history');
});

test('mailbox search treats SQL wildcard characters as literal user text', (t) => {
  const searchProject = 'literal-search';
  const fixture = new DatabaseSync(join(home, 'selfdrive.db'));
  const add = (id: string, subject: string, status: 'open' | 'closed', branch: string | null, text: string, updatedAt: number) => {
    fixture
      .prepare(
        `INSERT INTO mail_threads
          (id, project_id, peer_id, subject, status, waiting_on, opened_node, opened_name, opened_role, branch, created_at, updated_at, closed_at, closed_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, searchProject, peerId, subject, status, null, peerId, 'Peer', 'user', branch, 1, updatedAt, status === 'closed' ? 2 : null, status === 'closed' ? 'Peer · user' : null);
    fixture
      .prepare(
        `INSERT INTO mail_items
          (id, thread_id, project_id, from_node, from_name, from_role, to_role, kind, text, ts)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(`${id}-item`, id, searchProject, peerId, 'Peer', 'user', null, 'message', text, 1);
  };

  add('percent', 'Save 100%', 'open', null, 'discount discussion', 5);
  add('underscore', 'Release plan', 'open', 'sd/laptop/release_1', 'ready', 4);
  add('bang', 'Review', 'open', null, 'Important!', 3);
  add('plain', 'Plain thread', 'open', null, 'nothing special', 2);
  add('hundred', '100 tasks', 'open', null, 'count only', 1);
  add('closed-percent', 'Archived 100%', 'closed', null, 'archived discount', 7);
  add('closed-plain', 'Archived plain', 'closed', null, 'archived note', 6);

  t.after(() => {
    fixture.prepare('DELETE FROM mail_items WHERE project_id = ?').run(searchProject);
    fixture.prepare('DELETE FROM mail_threads WHERE project_id = ?').run(searchProject);
    fixture.close();
  });

  const ids = (opts: { closed?: boolean; q?: string } = {}) => threads(searchProject, opts).map((th) => th.id).sort();
  assert.deepEqual(ids(), ['bang', 'hundred', 'percent', 'plain', 'underscore'], 'control: unfiltered open list');
  assert.deepEqual(ids({ closed: true }), ['closed-percent', 'closed-plain'], 'control: unfiltered archive');
  assert.deepEqual(ids({ q: 'plain' }), ['plain'], 'control: ordinary subject search');
  assert.deepEqual(ids({ q: 'nothing' }), ['plain'], 'control: ordinary item-text search');
  assert.deepEqual(ids({ q: 'no-such' }), [], 'control: a missing literal has no matches');

  assert.deepEqual(ids({ q: '%' }), ['percent'], 'FAIL: a literal percent search returned unrelated open threads');
  assert.deepEqual(ids({ q: '_' }), ['underscore'], 'FAIL: a literal underscore search returned unrelated open threads');
  assert.deepEqual(ids({ q: '!' }), ['bang'], 'FAIL: the literal escape-character search did not match its own thread');
  assert.deepEqual(ids({ q: '100%' }), ['percent'], 'FAIL: a mixed literal/wildcard query also matched a thread without the percent sign');
  assert.deepEqual(ids({ q: ' % ' }), ['percent'], 'boundary: trimmed wildcard query must still be literal');
  assert.deepEqual(ids({ closed: true, q: '%' }), ['closed-percent'], 'FAIL: archive wildcard search returned unrelated archived threads');
});
