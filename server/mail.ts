import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { bus } from './bus.ts';
import { DATA_DIR } from './config.ts';
import * as mesh from './mesh.ts';
import * as shared from './shared.ts';
import { sdBranchLabel, type Role } from './types.ts';
import { t } from './i18n.ts';

/**
 * The mailbox of a shared project: threads between machines, each with a subject, who opened it, whom it waits on,
 * and a timeline (messages, requests, replies, git events, close). Both machines keep the same threads and items
 * (same ids); whoever writes stores it and sends it to the other side. Git events of a branch gather in one thread,
 * which closes when the branch is merged. Closed threads leave the list for the archive; they stay searchable.
 */

const db = new DatabaseSync(join(DATA_DIR, 'selfdrive.db'));
db.exec(`
CREATE TABLE IF NOT EXISTS mail_threads (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  peer_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  status TEXT NOT NULL,
  waiting_on TEXT,
  opened_node TEXT NOT NULL,
  opened_name TEXT NOT NULL,
  opened_role TEXT NOT NULL,
  branch TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  closed_at INTEGER,
  closed_by TEXT
);
CREATE INDEX IF NOT EXISTS mail_threads_project ON mail_threads(project_id, status, updated_at);
CREATE TABLE IF NOT EXISTS mail_items (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  from_node TEXT NOT NULL,
  from_name TEXT NOT NULL,
  from_role TEXT NOT NULL,
  to_role TEXT,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS mail_items_thread ON mail_items(thread_id, ts);
`);
// written here but not yet accepted by the other machine (it was off or unreachable): resent by flushOutbox()
if (!(db.prepare('PRAGMA table_info(mail_items)').all() as Row[]).some((c) => c.name === 'unsent')) db.exec('ALTER TABLE mail_items ADD COLUMN unsent INTEGER NOT NULL DEFAULT 0');

export type MailKind = 'message' | 'request' | 'reply' | 'event' | 'close' | 'reopen';
export type Sender = Role | 'user' | 'system';

export interface Thread {
  id: string;
  projectId: string;
  peerId: string;
  subject: string;
  status: 'open' | 'closed';
  /** node id that owes the next answer; null = nobody */
  waitingOn: string | null;
  openedNode: string;
  openedName: string;
  openedRole: Sender;
  branch: string | null;
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
  closedBy: string | null;
}
export interface Item {
  id: string;
  threadId: string;
  fromNode: string;
  fromName: string;
  fromRole: Sender;
  toRole: Role | null;
  kind: MailKind;
  text: string;
  ts: number;
  /** written here, not yet accepted by the other machine */
  pending?: boolean;
}

type Row = Record<string, any>;
const toThread = (r: Row): Thread => ({
  id: r.id,
  projectId: r.project_id,
  peerId: r.peer_id,
  subject: r.subject,
  status: r.status,
  waitingOn: r.waiting_on ?? null,
  openedNode: r.opened_node,
  openedName: r.opened_name,
  openedRole: r.opened_role,
  branch: r.branch ?? null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  closedAt: r.closed_at ?? null,
  closedBy: r.closed_by ?? null,
});
const toItem = (r: Row): Item => ({
  id: r.id,
  threadId: r.thread_id,
  fromNode: r.from_node,
  fromName: r.from_name,
  fromRole: r.from_role,
  toRole: r.to_role ?? null,
  kind: r.kind,
  text: r.text,
  ts: r.ts,
  ...(r.unsent ? { pending: true } : {}),
});

export function threads(projectId: string, opts: { closed?: boolean; q?: string } = {}): (Thread & { last: Item | null; count: number })[] {
  const q = opts.q?.trim();
  // A mailbox search is literal text: escape LIKE wildcards and the chosen escape character.
  const pattern = q ? `%${q.replace(/[!%_]/g, (c) => `!${c}`)}%` : '';
  const rows = db
    .prepare(
      `SELECT t.* FROM mail_threads t WHERE t.project_id = ? AND t.status = ?${
        q ? " AND (t.subject LIKE ? ESCAPE '!' OR t.branch LIKE ? ESCAPE '!' OR EXISTS (SELECT 1 FROM mail_items i WHERE i.thread_id = t.id AND i.text LIKE ? ESCAPE '!'))" : ''
      } ORDER BY t.updated_at DESC LIMIT 300`,
    )
    .all(projectId, opts.closed ? 'closed' : 'open', ...(q ? [pattern, pattern, pattern] : [])) as Row[];
  return rows.map((r) => {
    const t = toThread(r);
    const last = db.prepare('SELECT * FROM mail_items WHERE thread_id = ? ORDER BY ts DESC LIMIT 1').get(t.id) as Row | undefined;
    const count = (db.prepare('SELECT COUNT(*) AS n FROM mail_items WHERE thread_id = ?').get(t.id) as Row).n as number;
    return { ...t, last: last ? toItem(last) : null, count };
  });
}
export const counts = (projectId: string) => {
  const r = db
    .prepare(`SELECT SUM(status = 'open') AS open, SUM(status = 'closed') AS closed, SUM(status = 'open' AND waiting_on = ?) AS mine FROM mail_threads WHERE project_id = ?`)
    .get(mesh.node().id, projectId) as Row;
  return { open: r.open ?? 0, closed: r.closed ?? 0, waitingHere: r.mine ?? 0 };
};
export function thread(id: string): (Thread & { items: Item[] }) | null {
  const r = db.prepare('SELECT * FROM mail_threads WHERE id = ?').get(id) as Row | undefined;
  if (!r) return null;
  return { ...toThread(r), items: (db.prepare('SELECT * FROM mail_items WHERE thread_id = ? ORDER BY ts').all(id) as Row[]).map(toItem) };
}

function saveThread(t: Thread) {
  db.prepare(
    `INSERT INTO mail_threads (id, project_id, peer_id, subject, status, waiting_on, opened_node, opened_name, opened_role, branch, created_at, updated_at, closed_at, closed_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET subject = excluded.subject, status = excluded.status, waiting_on = excluded.waiting_on,
       updated_at = excluded.updated_at, closed_at = excluded.closed_at, closed_by = excluded.closed_by, branch = excluded.branch`,
  ).run(t.id, t.projectId, t.peerId, t.subject, t.status, t.waitingOn, t.openedNode, t.openedName, t.openedRole, t.branch, t.createdAt, t.updatedAt, t.closedAt, t.closedBy);
}
function saveItem(it: Item, projectId: string) {
  db.prepare(
    `INSERT OR IGNORE INTO mail_items (id, thread_id, project_id, from_node, from_name, from_role, to_role, kind, text, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(it.id, it.threadId, projectId, it.fromNode, it.fromName, it.fromRole, it.toRole, it.kind, it.text, it.ts);
}

/** Apply an item to its thread (status, whom it waits on, last change). Same rules on both machines. */
function apply(t: Thread, it: Item, fromPeer: boolean, peerNode: string): Thread {
  const me = mesh.node().id;
  const other = fromPeer ? me : peerNode; // the side that did not write this item
  const n: Thread = { ...t, updatedAt: Math.max(t.updatedAt, it.ts) };
  // A mirror can be retried after a newer item (or arrive late from another request). Keep the item as
  // history, but never let an older peer event undo a newer close/reopen or debt state here. Local writes
  // keep their existing order: a synthetic reopen is deliberately one millisecond before its own item.
  if (fromPeer && it.ts < t.updatedAt) return n;
  if (it.kind === 'close') Object.assign(n, { status: 'closed', closedAt: it.ts, closedBy: `${it.fromName} · ${it.fromRole}`, waitingOn: null });
  else if (it.kind === 'reopen') Object.assign(n, { status: 'open', closedAt: null, closedBy: null });
  else if (it.kind === 'request') n.waitingOn = other;
  // Only a reply answers a request: an FYI note ("message") leaves the debt alone, so the thread still shows
  // that an answer is owed until one actually arrives.
  else if (it.kind === 'reply') n.waitingOn = n.waitingOn === it.fromNode ? null : n.waitingOn;
  return n;
}

/** Hand an item to the agent it is addressed to (set by the runtime). */
let deliver: ((projectId: string, t: Thread, it: Item) => void) | null = null;
export const onDeliver = (fn: typeof deliver) => void (deliver = fn);

function linkFor(projectId: string, peerId?: string) {
  const ls = shared.links(projectId);
  const l = peerId ? ls.find((x) => x.peerId === peerId) : ls[0];
  if (!l) throw new Error(t('Bu proje başka bir makineyle bağlı değil (Ortak proje)'));
  return l;
}

/** Send to the paired machine; if it cannot be reached the item stays here and is retried with the next write. */
async function replicate(projectId: string, t: Thread, items: Item[]) {
  const l = linkFor(projectId, t.peerId);
  const peer = mesh.peer(l.peerId);
  if (!peer?.url || !peer.token) return false;
  try {
    await mesh.call(peer.url, `/mesh/api/projects/${encodeURIComponent(l.peerProjectId)}/mail/mirror`, {
      token: peer.token,
      body: { thread: { ...t, projectId: l.peerProjectId }, items },
      timeoutMs: 8000,
    });
    return true;
  } catch {
    return false;
  }
}

export interface Write {
  from: Sender;
  toRole: Role | null;
  kind: MailKind;
  text: string;
  threadId?: string;
  subject?: string;
  branch?: string | null;
  peerId?: string;
  /** System events may be added to a closed thread without reopening it. */
  keepClosed?: boolean;
}

/** Write here (an agent, the user or SelfDrive) and send it over. */
export async function write(projectId: string, w: Write): Promise<{ thread: Thread; item: Item; delivered: boolean }> {
  // Never cut a message silently: refuse it and let the caller split or shorten it. A truncated mail reads as
  // complete on both machines while the tail is simply gone.
  if (w.text.length > 8000) throw new Error(t('Mesaj çok uzun (en fazla 8000 karakter).'));
  const me = mesh.node();
  let th: Thread;
  if (w.threadId) {
    const cur = thread(w.threadId);
    if (!cur || cur.projectId !== projectId) throw new Error(t('konu bulunamadı: {id}', { id: w.threadId }));
    th = cur;
  } else {
    const l = linkFor(projectId, w.peerId);
    if (!w.subject?.trim()) throw new Error(t('yeni konu için subject gerekli'));
    const subject = w.subject.trim();
    if (subject.length > 140) throw new Error(t('Konu başlığı çok uzun (en fazla 140 karakter).'));
    const now = Date.now();
    th = {
      id: randomUUID(),
      projectId,
      peerId: l.peerId,
      subject,
      status: 'open',
      waitingOn: null,
      openedNode: me.id,
      openedName: me.name,
      openedRole: w.from,
      branch: w.branch ?? null,
      createdAt: now,
      updatedAt: now,
      closedAt: null,
      closedBy: null,
    };
  }
  const item: Item = { id: randomUUID(), threadId: th.id, fromNode: me.id, fromName: me.name, fromRole: w.from, toRole: w.toRole, kind: w.kind, text: w.text, ts: Date.now() };
  const peerNode = linkFor(projectId, th.peerId).peerId;
  // Writing into a closed thread (other than reopen/close) reopens it. This is a real item: both machines must see it.
  let reopen: Item | null = null;
  if (th.status === 'closed' && !w.keepClosed && item.kind !== 'close' && item.kind !== 'reopen') {
    reopen = { id: randomUUID(), threadId: th.id, fromNode: me.id, fromName: me.name, fromRole: w.from, toRole: null, kind: 'reopen', text: t('Konu yeniden açıldı'), ts: item.ts - 1 };
    th = apply(th, reopen, false, peerNode);
  }
  th = apply(th, item, false, peerNode);
  saveThread(th);
  if (reopen) saveItem(reopen, projectId);
  saveItem(item, projectId);
  bus.send({ type: 'mail', projectId });
  // anything older still waiting for this thread goes along, in order
  const backlog = (db.prepare('SELECT * FROM mail_items WHERE thread_id = ? AND unsent = 1 AND id != ? ORDER BY ts').all(th.id, item.id) as Row[]).map(toItem);
  const items = [...(reopen ? [reopen] : []), ...backlog, item];
  const delivered = await replicate(projectId, th, items);
  const ids = items.map((i) => i.id);
  db.prepare(`UPDATE mail_items SET unsent = ? WHERE id IN (${ids.map(() => '?').join(',')})`).run(delivered ? 0 : 1, ...ids);
  return { thread: th, item, delivered };
}

/** The other machine wrote: store it and deliver to the addressed agent here. */
export function receive(projectId: string, peerId: string, t: Thread, items: Item[]) {
  if (!t || typeof t.id !== 'string' || !Array.isArray(items)) throw new Error('bad mirror');
  let cur = thread(t.id);
  // a peer writes only into its own threads of this project
  if (cur && (cur.projectId !== projectId || cur.peerId !== peerId)) throw new Error('not your thread');
  const cut = (v: unknown, n: number) => String(v ?? '').slice(0, n);
  t = { ...t, subject: cut(t.subject, 200), branch: t.branch ? cut(t.branch, 200) : null };
  // Do not drop items silently: the sender marks the whole batch sent on a 2xx, so a cut tail would be lost
  // for good. The mirror body is already bounded by the mesh API's request size limit.
  items = items.map((it) => ({
    ...it,
    id: cut(it.id, 64),
    threadId: t.id,
    fromName: cut(it.fromName, 80),
    fromRole: (['manager', 'developer', 'auditor', 'user', 'system'] as string[]).includes(it.fromRole as string) ? it.fromRole : 'system',
    toRole: it.toRole && (['manager', 'developer', 'auditor'] as string[]).includes(it.toRole) ? it.toRole : null,
    kind: (['message', 'request', 'reply', 'event', 'close', 'reopen'] as string[]).includes(it.kind) ? it.kind : 'message',
    text: String(it.text ?? ''),
    ts: Number(it.ts) || Date.now(),
  }));
  const local: Thread = { ...t, projectId, peerId };
  let merged: Thread = cur ? { ...cur } : local;
  const seen = new Set((cur?.items ?? []).map((x) => x.id));
  for (const it of items) {
    if (seen.has(it.id)) continue;
    seen.add(it.id);
    merged = apply(merged, it, true, peerId);
    saveItem(it, projectId);
    if (it.toRole) deliver?.(projectId, merged, it);
  }
  // A thread we already have keeps its local subject/branch; a new one starts from the peer's copy.
  saveThread(merged);
  bus.send({ type: 'mail', projectId });
}

/** Git events of a branch gather in one thread (main machine only); merged closes it. */
export async function branchEvent(projectId: string, branch: string, text: string, merged: boolean, notify: Role | null) {
  // A later prune may follow the merge; append it to the same thread instead of opening a duplicate.
  const existing =
    threads(projectId).find((t) => t.branch === branch) ?? threads(projectId, { closed: true }).find((t) => t.branch === branch);
  const r = await write(projectId, {
    from: 'system',
    toRole: notify,
    kind: 'event',
    text,
    threadId: existing?.id,
    subject: existing ? undefined : t('Dal {branch}', { branch: sdBranchLabel(branch) }),
    branch,
    keepClosed: true,
  });
  if (merged) await write(projectId, { from: 'system', toRole: null, kind: 'close', text: t('main\'e birleştirildi; konu kapandı.'), threadId: r.thread.id });
}

/** Resend what the other machine has not accepted yet (it was off); safe to repeat — the receiver ignores known ids. */
export async function flushOutbox() {
  const rows = db.prepare('SELECT DISTINCT thread_id, project_id FROM mail_items WHERE unsent = 1').all() as Row[];
  for (const r of rows) {
    const t = thread(r.thread_id);
    if (!t) continue;
    const items = (db.prepare('SELECT * FROM mail_items WHERE thread_id = ? AND unsent = 1 ORDER BY ts').all(t.id) as Row[]).map(toItem);
    try {
      if (await replicate(r.project_id, t, items)) db.prepare('UPDATE mail_items SET unsent = 0 WHERE thread_id = ? AND unsent = 1').run(t.id);
    } catch {}
  }
}
export const unsentCount = (projectId: string) => (db.prepare('SELECT COUNT(*) AS n FROM mail_items WHERE project_id = ? AND unsent = 1').get(projectId) as Row).n as number;
