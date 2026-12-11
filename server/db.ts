import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR } from './config.ts';
import { defaultSkills } from './skills.ts';
import {
  TASK_STATUSES,
  type AttentionAction,
  type Evidence,
  type Attention,
  type AgentMessage,
  type GlobalSettings,
  type MessageKind,
  type Party,
  type Subagent,
  type TaskComment,
  type TaskHistoryItem,
  type ChatItem,
  type Project,
  type ProjectSettings,
  type ServerTarget,
  type Role,
  type Task,
  type TaskPriority,
  type TaskStatus,
  type TimelineEvent,
  type Trigger,
  type TriggerEvent,
} from './types.ts';

const TASK_PRIORITIES: TaskPriority[] = ['low', 'normal', 'high', 'urgent'];
const db = new DatabaseSync(join(DATA_DIR, 'selfdrive.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  settings TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  adapter TEXT NOT NULL,
  session_id TEXT NOT NULL,
  resumable INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, role, adapter)
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normal',
  sort REAL NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chat (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  item TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_project ON chat(project_id, role, ts);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  text TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS events_project ON events(project_id, id);
CREATE TABLE IF NOT EXISTS triggers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  match TEXT,
  target TEXT NOT NULL,
  message TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS task_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author TEXT NOT NULL,
  text TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sender TEXT NOT NULL,
  recipient TEXT NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  task_id INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  wake INTEGER NOT NULL DEFAULT 1,
  steer INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  delivered_at INTEGER
);
CREATE INDEX IF NOT EXISTS messages_pending ON messages(project_id, recipient, status);
CREATE TABLE IF NOT EXISTS subagents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  started_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS attention (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  reason TEXT NOT NULL,
  need TEXT NOT NULL,
  options TEXT NOT NULL DEFAULT '[]',
  auto INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open',
  answer TEXT,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);
CREATE TABLE IF NOT EXISTS evidence (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id INTEGER,
  kind TEXT NOT NULL,
  by TEXT NOT NULL,
  data TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS evidence_task ON evidence(project_id, task_id, id);
-- the board query (project, order) and the comment count per task, without full scans
CREATE INDEX IF NOT EXISTS tasks_project_sort ON tasks(project_id, sort, id);
CREATE INDEX IF NOT EXISTS task_comments_task ON task_comments(task_id);
CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

// Columns added after the first release.
const cols = (table: string) => (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
if (!cols('projects').includes('running')) db.exec('ALTER TABLE projects ADD COLUMN running INTEGER NOT NULL DEFAULT 0');
if (cols('attention').length && !cols('attention').includes('action')) db.exec('ALTER TABLE attention ADD COLUMN action TEXT');
if (!cols('projects').includes('last_active_at')) db.exec('ALTER TABLE projects ADD COLUMN last_active_at INTEGER');
if (!cols('projects').includes('hold')) db.exec('ALTER TABLE projects ADD COLUMN hold TEXT');
if (!cols('projects').includes('planning')) db.exec('ALTER TABLE projects ADD COLUMN planning TEXT');
// Structured task history for the kanban timeline (status moves, edits, deletions; creation and comments come from their own tables).
db.exec(`CREATE TABLE IF NOT EXISTS task_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  by TEXT NOT NULL,
  from_v TEXT,
  to_v TEXT,
  text TEXT,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS task_history_project_ts ON task_history(project_id, ts);`);

type Row = Record<string, any>;

/** Fill in settings fields that older rows do not have. */
function normalizeSettings(s: any): ProjectSettings {
  return {
    heartbeatMin: s.heartbeatMin ?? 10,
    autopilot: s.autopilot ?? true,
    fullAuto: s.fullAuto ?? false,
    maxAutoWakes: s.maxAutoWakes ?? 30,
    agents: {
      manager: { adapter: 'codex', model: null, effort: null, permission: 'read-only', ...s.agents?.manager },
      developer: { adapter: 'claude', model: null, effort: null, permission: 'acceptEdits', ...s.agents?.developer },
      auditor: { adapter: 'codex', model: null, effort: null, permission: 'read-only', ...s.agents?.auditor },
    },
    instructions: { manager: '', developer: '', auditor: '', ...(s.instructions ?? {}) },
    auditor: s.auditor ?? false,
    doneChecks: Array.isArray(s.doneChecks) ? s.doneChecks : [],
    skills: Array.isArray(s.skills) ? s.skills : defaultSkills(),
    wipLimit: typeof s.wipLimit === 'number' ? s.wipLimit : 1,
    phaseAdvance: s.phaseAdvance === 'auto' ? 'auto' : 'ask',
    promptOverride: { manager: '', developer: '', auditor: '', ...(s.promptOverride ?? {}) },
    promptBase: { manager: '', developer: '', auditor: '', ...(s.promptBase ?? {}) },
    servers: Array.isArray(s.servers) ? s.servers.map(normalizeServer).filter((x: ServerTarget | null): x is ServerTarget => !!x) : [],
    autoPush: {
      enabled: !!s.autoPush?.enabled,
      every: Number.isInteger(s.autoPush?.every) && s.autoPush.every > 0 ? s.autoPush.every : 5,
    },
  };
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
function normalizeServer(v: any): ServerTarget | null {
  if (!v || typeof v !== 'object' || !str(v.name)) return null;
  const port = Number(v.port);
  return {
    id: str(v.id) || Math.random().toString(36).slice(2, 10),
    name: str(v.name),
    aliases: Array.isArray(v.aliases) ? v.aliases.map(str).filter(Boolean) : [],
    env: ['production', 'staging', 'test'].includes(v.env) ? v.env : 'other',
    host: str(v.host),
    user: str(v.user),
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : null,
    keyPath: str(v.keyPath),
    path: str(v.path),
    deploy: typeof v.deploy === 'string' ? v.deploy : '',
    notes: typeof v.notes === 'string' ? v.notes : '',
  };
}

const toProject = (r: Row): Project => ({
  id: r.id,
  name: r.name,
  path: r.path,
  createdAt: r.created_at,
  settings: normalizeSettings(JSON.parse(r.settings)),
  running: !!r.running,
  lastActiveAt: r.last_active_at ?? null,
  hold: r.hold ? JSON.parse(r.hold) : null,
  planning: r.planning ? JSON.parse(r.planning) : null,
});
const toTask = (r: Row): Task => ({
  id: r.id,
  projectId: r.project_id,
  title: r.title,
  description: r.description,
  status: r.status,
  priority: r.priority,
  sort: r.sort,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  comments: r.comments ?? 0,
});
const toTrigger = (r: Row): Trigger => ({
  id: r.id,
  projectId: r.project_id,
  event: r.event,
  match: r.match,
  target: r.target,
  message: r.message,
  enabled: !!r.enabled,
  createdBy: r.created_by,
  createdAt: r.created_at,
});

export const projects = {
  list(): Project[] {
    return (db.prepare('SELECT * FROM projects ORDER BY sort, created_at').all() as Row[]).map(toProject);
  },
  get(id: string): Project | null {
    const r = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Row | undefined;
    return r ? toProject(r) : null;
  },
  create(name: string, path: string, settings: ProjectSettings): Project {
    const id = randomUUID().slice(0, 8);
    db.prepare('INSERT INTO projects (id, name, path, created_at, settings) VALUES (?, ?, ?, ?, ?)').run(
      id,
      name,
      path,
      Date.now(),
      JSON.stringify(settings),
    );
    return this.get(id)!;
  },
  update(id: string, patch: { name?: string; settings?: ProjectSettings }) {
    if (patch.name !== undefined) db.prepare('UPDATE projects SET name = ? WHERE id = ?').run(patch.name, id);
    if (patch.settings) db.prepare('UPDATE projects SET settings = ? WHERE id = ?').run(JSON.stringify(patch.settings), id);
    return this.get(id);
  },
  remove(id: string) {
    // Relational rows cascade, but kv keys are plain text: clear this project's namespace too.
    // Otherwise importing the same project id later inherits stale reports, points and branch snapshots.
    for (const row of db.prepare('SELECT key FROM kv').all() as Row[])
      if (String(row.key).endsWith(`:${id}`) || String(row.key).startsWith(`picked:${id}:`)) db.prepare('DELETE FROM kv WHERE key = ?').run(row.key);
    db.prepare('DELETE FROM projects WHERE id = ?').run(id);
  },
  setPlanning(id: string, planning: Project['planning']) {
    db.prepare('UPDATE projects SET planning = ? WHERE id = ?').run(planning ? JSON.stringify(planning) : null, id);
  },
  setHold(id: string, hold: Project['hold']) {
    db.prepare('UPDATE projects SET hold = ? WHERE id = ?').run(hold ? JSON.stringify(hold) : null, id);
  },
  setRunning(id: string, running: boolean) {
    db.prepare('UPDATE projects SET running = ?, last_active_at = ? WHERE id = ?').run(running ? 1 : 0, Date.now(), id);
  },
};

export const sessions = {
  get(projectId: string, role: Role, adapter: string): { sessionId: string; resumable: boolean } | null {
    const r = db
      .prepare('SELECT * FROM sessions WHERE project_id = ? AND role = ? AND adapter = ?')
      .get(projectId, role, adapter) as Row | undefined;
    return r ? { sessionId: r.session_id, resumable: !!r.resumable } : null;
  },
  set(projectId: string, role: Role, adapter: string, sessionId: string, resumable: boolean) {
    db.prepare(
      `INSERT INTO sessions (project_id, role, adapter, session_id, resumable) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(project_id, role, adapter) DO UPDATE SET session_id = excluded.session_id, resumable = excluded.resumable`,
    ).run(projectId, role, adapter, sessionId, resumable ? 1 : 0);
  },
  clear(projectId: string, role: Role, adapter: string) {
    db.prepare('DELETE FROM sessions WHERE project_id = ? AND role = ? AND adapter = ?').run(projectId, role, adapter);
  },
};

/** Keep a logical write and its audit metadata in the same synchronous SQLite transaction. */
function writeTransaction<T>(write: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = write();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

export const tasks = {
  list(projectId: string): Task[] {
    return (db.prepare(`SELECT t.*, (SELECT COUNT(*) FROM task_comments c WHERE c.task_id = t.id) AS comments FROM tasks t WHERE project_id = ? ORDER BY sort, id`).all(projectId) as Row[]).map(toTask);
  },
  get(id: number): Task | null {
    const r = db.prepare('SELECT t.*, (SELECT COUNT(*) FROM task_comments c WHERE c.task_id = t.id) AS comments FROM tasks t WHERE id = ?').get(id) as Row | undefined;
    return r ? toTask(r) : null;
  },
  create(
    projectId: string,
    input: { title: string; description?: string; status?: TaskStatus; priority?: TaskPriority },
    createdBy: string,
  ): Task {
    const status = input.status ?? 'todo';
    if (!TASK_STATUSES.includes(status)) throw new Error('bad status');
    if (input.priority !== undefined && !TASK_PRIORITIES.includes(input.priority)) throw new Error('bad priority');
    const max = db.prepare('SELECT MAX(sort) AS m FROM tasks WHERE project_id = ?').get(projectId) as Row;
    const now = Date.now();
    const res = db
      .prepare(
        `INSERT INTO tasks (project_id, title, description, status, priority, sort, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        projectId,
        input.title,
        input.description ?? '',
        status,
        input.priority ?? 'normal',
        (max?.m ?? 0) + 1,
        createdBy,
        now,
        now,
      );
    return this.get(Number(res.lastInsertRowid))!;
  },
  update(
    id: number,
    patch: Partial<Pick<Task, 'title' | 'description' | 'status' | 'priority' | 'sort'>>,
    by = 'unknown',
  ): Task | null {
    if (patch.priority !== undefined && !TASK_PRIORITIES.includes(patch.priority)) throw new Error('bad priority');
    return writeTransaction(() => {
      const cur = this.get(id);
      if (!cur) return null;
      const next = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
      db.prepare(
        'UPDATE tasks SET title = ?, description = ?, status = ?, priority = ?, sort = ?, updated_at = ? WHERE id = ?',
      ).run(next.title, next.description, next.status, next.priority, next.sort, Date.now(), id);
      if (next.status !== cur.status) history.add(cur.projectId, id, next.title, 'status', by, cur.status, next.status);
      const edited = (['title', 'description', 'priority'] as const).filter((k) => next[k] !== cur[k]);
      if (edited.length) history.add(cur.projectId, id, next.title, 'edited', by, null, null, edited.join(', '));
      return this.get(id);
    });
  },
  remove(id: number, by = 'unknown') {
    return writeTransaction(() => {
      const cur = this.get(id);
      db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
      if (cur) history.add(cur.projectId, id, cur.title, 'deleted', by, cur.status, null);
    });
  },
  comment(taskId: number, author: string, text: string): TaskComment {
    return writeTransaction(() => {
      const ts = Date.now();
      const res = db.prepare('INSERT INTO task_comments (task_id, author, text, ts) VALUES (?, ?, ?, ?)').run(taskId, author, text, ts);
      db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(ts, taskId);
      return { id: Number(res.lastInsertRowid), taskId, author, text, ts };
    });
  },
  comments(taskId: number): TaskComment[] {
    return (db.prepare('SELECT * FROM task_comments WHERE task_id = ? ORDER BY id').all(taskId) as Row[]).map((r) => ({
      id: r.id,
      taskId: r.task_id,
      author: r.author,
      text: r.text,
      ts: r.ts,
    }));
  },
};

const toMessage = (r: Row): AgentMessage => ({
  id: r.id,
  projectId: r.project_id,
  sender: r.sender,
  recipient: r.recipient,
  kind: r.kind,
  text: r.text,
  taskId: r.task_id ?? null,
  status: r.status,
  wake: !!r.wake,
  steer: !!r.steer,
  createdAt: r.created_at,
  deliveredAt: r.delivered_at ?? null,
});

export const messages = {
  add(
    projectId: string,
    m: { sender: Party; recipient: Role; kind: MessageKind; text: string; taskId?: number | null; wake?: boolean; steer?: boolean },
  ): AgentMessage {
    const res = db
      .prepare(
        'INSERT INTO messages (project_id, sender, recipient, kind, text, task_id, status, wake, steer, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(projectId, m.sender, m.recipient, m.kind, m.text, m.taskId ?? null, 'pending', m.wake === false ? 0 : 1, m.steer ? 1 : 0, Date.now());
    return this.get(Number(res.lastInsertRowid))!;
  },
  get(id: number): AgentMessage | null {
    const r = db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Row | undefined;
    return r ? toMessage(r) : null;
  },
  pending(projectId: string, recipient: Role): AgentMessage[] {
    return (
      db.prepare("SELECT * FROM messages WHERE project_id = ? AND recipient = ? AND status = 'pending' ORDER BY id").all(projectId, recipient) as Row[]
    ).map(toMessage);
  },
  markDelivered(ids: number[]): AgentMessage[] {
    const now = Date.now();
    const stmt = db.prepare("UPDATE messages SET status = 'delivered', delivered_at = ? WHERE id = ?");
    for (const id of ids) stmt.run(now, id);
    return ids.map((id) => this.get(id)!).filter(Boolean);
  },
  list(projectId: string, limit = 200): AgentMessage[] {
    return (db.prepare('SELECT * FROM messages WHERE project_id = ? ORDER BY id DESC LIMIT ?').all(projectId, limit) as Row[]).map(toMessage).reverse();
  },
};

export const subagents = {
  upsert(s: Subagent) {
    db.prepare(
      'INSERT INTO subagents (id, project_id, data, started_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data',
    ).run(s.id, s.projectId, JSON.stringify(s), s.startedAt);
  },
  get(id: string): Subagent | null {
    const r = db.prepare('SELECT data FROM subagents WHERE id = ?').get(id) as Row | undefined;
    return r ? JSON.parse(r.data) : null;
  },
  list(projectId: string, limit = 100): Subagent[] {
    return (db.prepare('SELECT data FROM subagents WHERE project_id = ? ORDER BY started_at DESC LIMIT ?').all(projectId, limit) as Row[])
      .map((r) => JSON.parse(r.data) as Subagent)
      .reverse();
  },
  /**
   * Running subagents whose owner is gone cannot be followed any more: at daemon start, and when their
   * agent process is stopped or replaced — a subagent cannot outlive the process that spawned it.
   */
  closeStale(projectId?: string, role?: Role, note = 'lost track (daemon restarted)'): Subagent[] {
    const rows = (projectId ? db.prepare('SELECT data FROM subagents WHERE project_id = ?').all(projectId) : db.prepare('SELECT data FROM subagents').all()) as Row[];
    const closed: Subagent[] = [];
    for (const r of rows) {
      const s = JSON.parse(r.data) as Subagent;
      if (s.status !== 'running' || (role && s.role !== role)) continue;
      const next: Subagent = { ...s, status: 'failed', endedAt: s.endedAt ?? Date.now(), lastMessage: s.lastMessage ?? note };
      this.upsert(next);
      closed.push(next);
    }
    return closed;
  },
};

const toAttention = (r: Row): Attention => ({
  id: r.id,
  projectId: r.project_id,
  role: r.role,
  reason: r.reason,
  need: r.need,
  options: JSON.parse(r.options),
  auto: !!r.auto,
  action: r.action ? JSON.parse(r.action) : null,
  status: r.status,
  answer: r.answer ?? null,
  createdAt: r.created_at,
  resolvedAt: r.resolved_at ?? null,
});

export const attention = {
  add(projectId: string, a: { role: Role; reason: string; need: string; options?: string[]; auto?: boolean; action?: AttentionAction | null }): Attention {
    const res = db
      .prepare('INSERT INTO attention (project_id, role, reason, need, options, auto, action, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(projectId, a.role, a.reason, a.need, JSON.stringify(a.options ?? []), a.auto ? 1 : 0, a.action ? JSON.stringify(a.action) : null, Date.now());
    return this.get(Number(res.lastInsertRowid))!;
  },
  get(id: number): Attention | null {
    const r = db.prepare('SELECT * FROM attention WHERE id = ?').get(id) as Row | undefined;
    return r ? toAttention(r) : null;
  },
  open(projectId: string): Attention[] {
    return (db.prepare("SELECT * FROM attention WHERE project_id = ? AND status = 'open' ORDER BY id").all(projectId) as Row[]).map(toAttention);
  },
  resolve(id: number, status: 'answered' | 'dismissed', answer: string | null): Attention | null {
    db.prepare('UPDATE attention SET status = ?, answer = ?, resolved_at = ? WHERE id = ?').run(status, answer, Date.now(), id);
    return this.get(id);
  },
};

const toEvidence = (r: Row): Evidence => ({
  id: r.id,
  projectId: r.project_id,
  taskId: r.task_id ?? null,
  kind: r.kind,
  by: r.by,
  data: JSON.parse(r.data),
  ts: r.ts,
});

export const evidence = {
  add(projectId: string, e: { taskId: number | null; kind: Evidence['kind']; by: string; data: unknown }): Evidence {
    const res = db
      .prepare('INSERT INTO evidence (project_id, task_id, kind, by, data, ts) VALUES (?, ?, ?, ?, ?, ?)')
      .run(projectId, e.taskId, e.kind, e.by, JSON.stringify(e.data), Date.now());
    return toEvidence(db.prepare('SELECT * FROM evidence WHERE id = ?').get(Number(res.lastInsertRowid)) as Row);
  },
  forTask(projectId: string, taskId: number): Evidence[] {
    return (db.prepare('SELECT * FROM evidence WHERE project_id = ? AND task_id = ? ORDER BY id').all(projectId, taskId) as Row[]).map(toEvidence);
  },
  list(projectId: string, limit = 300): Evidence[] {
    return (db.prepare('SELECT * FROM evidence WHERE project_id = ? ORDER BY id DESC LIMIT ?').all(projectId, limit) as Row[]).map(toEvidence).reverse();
  },
  latest(projectId: string, taskId: number, kind: Evidence['kind']): Evidence | null {
    const r = db.prepare('SELECT * FROM evidence WHERE project_id = ? AND task_id = ? AND kind = ? ORDER BY id DESC LIMIT 1').get(projectId, taskId, kind) as Row | undefined;
    return r ? toEvidence(r) : null;
  },
};

const GLOBAL_DEFAULTS: GlobalSettings = {
  caffeinate: 'running',
  caffeinateDisplay: false,
  autoResume: false,
  language: 'English',
  uiLanguage: 'en',
  watchdog: { enabled: true, toolWarnMin: 20, toolAlertMin: 45, autoKillMin: 90, memoryPause: true },
  report: { enabled: true, time: '08:00' },
  agentBrowser: true,
  guard: { rules: {}, custom: [] },
  updateCheck: true,
};

/** Small JSON values that survive restarts (usage snapshots, …). */
/**
 * Once per database: done tasks closed before verdicts were written onto the checklist get their "- [ ]" lines
 * ticked from the last accepted verdict. Only tasks with nothing ticked yet (a hand-ticked list is left alone).
 * `tick` is verify.ts's tickCriteria (passed in, so this module does not import the verifier).
 */
export function backfillCriteriaTicks(tick: (d: string, r: { item: string; ok: boolean }[], pass: boolean) => string): number {
  const KEY = 'migrated:criteria-ticks';
  if (kv.get(KEY)) return 0;
  const rows = db.prepare("SELECT id, project_id, description FROM tasks WHERE status = 'done' AND description LIKE '%[ ]%'").all() as Row[];
  const last = db.prepare("SELECT data FROM evidence WHERE project_id = ? AND task_id = ? AND kind = 'verdict' ORDER BY id DESC");
  const put = db.prepare('UPDATE tasks SET description = ? WHERE id = ?');
  let n = 0;
  for (const r of rows) {
    if (/^\s*[-*]\s*\[[xX]\]\s+\S/m.test(r.description)) continue;
    const pass = (last.all(r.project_id, r.id) as Row[]).map((e) => JSON.parse(e.data)).find((d) => d?.verdict === 'pass');
    if (!pass) continue;
    const next = tick(r.description, Array.isArray(pass.criteria) ? pass.criteria : [], true);
    if (next !== r.description) {
      put.run(next, r.id);
      n++;
    }
  }
  kv.set(KEY, { at: Date.now(), tasks: n });
  return n;
}

export const kv = {
  get<T>(key: string): T | null {
    const r = db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as Row | undefined;
    try {
      return r ? (JSON.parse(r.value) as T) : null;
    } catch {
      return null;
    }
  },
  set(key: string, value: unknown) {
    db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
  },
};

// Installs from before the interface had languages were Turkish throughout: keep them so (new installs follow the
// language picked on the first screen).
if (!db.prepare("SELECT 1 FROM kv WHERE key = 'global'").get() && (db.prepare('SELECT COUNT(*) AS n FROM projects').get() as Row).n > 0)
  db.prepare("INSERT INTO kv (key, value) VALUES ('global', ?)").run(JSON.stringify({ language: 'Turkish', uiLanguage: 'tr' }));

/** A corrupt or non-object global row is no settings at all: callers must get defaults, not a daemon crash. */
function storedGlobal(): Record<string, any> {
  const r = db.prepare("SELECT value FROM kv WHERE key = 'global'").get() as Row | undefined;
  if (!r) return {};
  try {
    const v = JSON.parse(r.value);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

export const globalSettings = {
  /** The interface language stored by a browser, or null when nobody chose one yet. */
  storedUiLanguage(): string | null {
    return storedGlobal().uiLanguage ?? null;
  },
  get(): GlobalSettings {
    const v = storedGlobal();
    return { ...GLOBAL_DEFAULTS, ...v, watchdog: { ...GLOBAL_DEFAULTS.watchdog, ...(v.watchdog ?? {}) }, report: { ...GLOBAL_DEFAULTS.report, ...(v.report ?? {}) },
      guard: {
        rules: v.guard?.rules && typeof v.guard.rules === 'object' ? v.guard.rules : {},
        custom: Array.isArray(v.guard?.custom) ? v.guard.custom : [],
      },
    };
  },
  set(s: GlobalSettings) {
    db.prepare("INSERT INTO kv (key, value) VALUES ('global', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(s));
  },
};

export const chat = {
  list(projectId: string, role: Role, limit = 300): ChatItem[] {
    const rows = db
      .prepare('SELECT item FROM chat WHERE project_id = ? AND role = ? ORDER BY ts DESC, rowid DESC LIMIT ?')
      .all(projectId, role, limit) as Row[];
    return rows.map((r) => JSON.parse(r.item) as ChatItem).reverse();
  },
  /** Items left "running" by an agent that is gone (stopped, crashed, previous daemon run): mark them interrupted. */
  closeRunning(projectId: string | null, role: Role | null): ChatItem[] {
    const where = `json_extract(item, '$.status') = 'running'${projectId ? ' AND project_id = ?' : ''}${role ? ' AND role = ?' : ''}`;
    const args = [projectId, role].filter((x): x is string => !!x);
    const rows = db.prepare(`SELECT item FROM chat WHERE ${where}`).all(...args) as Row[];
    if (!rows.length) return [];
    db.prepare(`UPDATE chat SET item = json_set(item, '$.status', 'interrupted') WHERE ${where}`).run(...args);
    return rows.map((r) => ({ ...(JSON.parse(r.item) as ChatItem), status: 'interrupted' }));
  },
  upsert(projectId: string, item: ChatItem) {
    db.prepare(
      `INSERT INTO chat (id, project_id, role, item, ts) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET item = excluded.item, ts = excluded.ts`,
    ).run(item.id, projectId, item.role, JSON.stringify(item), item.ts);
  },
};

export const history = {
  add(projectId: string, taskId: number, title: string, kind: TaskHistoryItem['kind'], by: string, from: string | null = null, to: string | null = null, text: string | null = null) {
    db.prepare('INSERT INTO task_history (project_id, task_id, title, kind, by, from_v, to_v, text, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      projectId,
      taskId,
      title,
      kind,
      by,
      from,
      to,
      text,
      Date.now(),
    );
  },
  /** Everything that happened to the board in `[since, until]` (newest first): moves, edits, deletions, new tasks, comments, verdicts. */
  since(projectId: string, since: number, limit = 1500, taskId?: number, until = Number.MAX_SAFE_INTEGER): TaskHistoryItem[] {
    const out: TaskHistoryItem[] = [];
    // Optional single-task filter, appended to each query as "AND <col> = ?".
    // A non-numeric query filter is a no match, never SQL text: task ids are positive integers.
    const hasTask = taskId != null;
    const taskFilter = taskId != null && Number.isFinite(taskId) ? taskId : -1;
    const f = (col: string) => (hasTask ? ` AND ${col} = ?` : '');
    const args = () => (hasTask ? [projectId, since, until, taskFilter, limit] : [projectId, since, until, limit]);
    for (const r of db.prepare(`SELECT * FROM task_history WHERE project_id = ? AND ts > ? AND ts <= ?${f('task_id')} ORDER BY ts DESC LIMIT ?`).all(...args()) as Row[])
      out.push({ ts: r.ts, taskId: r.task_id, title: r.title, kind: r.kind, by: r.by, from: r.from_v, to: r.to_v, text: r.text });
    for (const r of db.prepare(`SELECT id, title, COALESCE((SELECT h.from_v FROM task_history h WHERE h.task_id = tasks.id AND h.kind = 'status' ORDER BY h.ts LIMIT 1), status) AS status, created_by, created_at FROM tasks WHERE project_id = ? AND created_at > ? AND created_at <= ?${f('id')} ORDER BY created_at DESC LIMIT ?`).all(...args()) as Row[])
      out.push({ ts: r.created_at, taskId: r.id, title: r.title, kind: 'created', by: r.created_by, to: r.status });
    for (const r of db
      .prepare(`SELECT c.task_id, c.author, c.text, c.ts, t.title FROM task_comments c JOIN tasks t ON t.id = c.task_id WHERE t.project_id = ? AND c.ts > ? AND c.ts <= ?${f('c.task_id')} ORDER BY c.ts DESC LIMIT ?`)
      .all(...args()) as Row[])
      out.push({ ts: r.ts, taskId: r.task_id, title: r.title, kind: 'comment', by: r.author, text: r.text });
    for (const r of db
      .prepare(
        `SELECT e.task_id, e.by, e.data, e.ts, t.title FROM evidence e JOIN tasks t ON t.id = e.task_id WHERE e.project_id = ? AND e.kind IN ('verdict', 'override') AND e.ts > ? AND e.ts <= ?${f('e.task_id')} ORDER BY e.ts DESC LIMIT ?`,
      )
      .all(...args()) as Row[]) {
      const d = JSON.parse(r.data ?? '{}');
      out.push({ ts: r.ts, taskId: r.task_id, title: r.title, kind: 'verdict', by: r.by, to: d.verdict ?? 'override', text: d.summary ?? d.reason ?? null });
    }
    return out.sort((a, b) => b.ts - a.ts).slice(0, limit);
  },
};

export const events = {
  add(projectId: string, type: string, text: string): TimelineEvent {
    const ts = Date.now();
    const res = db.prepare('INSERT INTO events (project_id, type, text, ts) VALUES (?, ?, ?, ?)').run(projectId, type, text, ts);
    return { id: Number(res.lastInsertRowid), projectId, type, text, ts };
  },
  list(projectId: string, limit = 200): TimelineEvent[] {
    const rows = db
      .prepare('SELECT * FROM events WHERE project_id = ? ORDER BY id DESC LIMIT ?')
      .all(projectId, limit) as Row[];
    return rows.map((r) => ({ id: r.id, projectId: r.project_id, type: r.type, text: r.text, ts: r.ts })).reverse();
  },
  /** The newest `limit` events of the given types in `(since, until]`, oldest first: filtered before the limit, unlike list(). */
  window(projectId: string, since: number, until: number, types: string[], limit: number): TimelineEvent[] {
    if (!types.length) return [];
    const rows = db
      .prepare(`SELECT * FROM events WHERE project_id = ? AND ts > ? AND ts <= ? AND type IN (${types.map(() => '?').join(', ')}) ORDER BY id DESC LIMIT ?`)
      .all(projectId, since, until, ...types, limit) as Row[];
    return rows.map((r) => ({ id: r.id, projectId: r.project_id, type: r.type, text: r.text, ts: r.ts })).reverse();
  },
};

export const triggers = {
  list(projectId: string): Trigger[] {
    return (db.prepare('SELECT * FROM triggers WHERE project_id = ? ORDER BY id').all(projectId) as Row[]).map(toTrigger);
  },
  create(
    projectId: string,
    input: { event: TriggerEvent; match?: string | null; target: Role; message: string },
    createdBy: string,
  ): Trigger {
    const res = db
      .prepare(
        'INSERT INTO triggers (project_id, event, match, target, message, enabled, created_by, created_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)',
      )
      .run(projectId, input.event, input.match ?? null, input.target, input.message, createdBy, Date.now());
    return toTrigger(db.prepare('SELECT * FROM triggers WHERE id = ?').get(Number(res.lastInsertRowid)) as Row);
  },
  setEnabled(id: number, enabled: boolean) {
    db.prepare('UPDATE triggers SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id);
  },
  remove(id: number) {
    db.prepare('DELETE FROM triggers WHERE id = ?').run(id);
  },
  get(id: number): Trigger | null {
    const r = db.prepare('SELECT * FROM triggers WHERE id = ?').get(id) as Row | undefined;
    return r ? toTrigger(r) : null;
  },
};

/**
 * Moving a project to another machine: every row that belongs to it, as plain column/value objects.
 * Agent sessions stay behind (their transcripts live on this machine); task ids are kept, since commits, documents and
 * conversations refer to them by number.
 */
const OWNED = ['tasks', 'task_history', 'evidence', 'chat', 'messages', 'events', 'triggers', 'attention'] as const;
export interface ProjectBundle {
  format: 'selfdrive-project';
  version: 1;
  project: Row;
  rows: Record<string, Row[]>;
  kv: { key: string; value: string }[];
}

export function exportProject(id: string): ProjectBundle {
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Row | undefined;
  if (!project) throw new Error('no such project');
  const rows: Record<string, Row[]> = {};
  for (const t of OWNED) rows[t] = db.prepare(`SELECT * FROM ${t} WHERE project_id = ? ORDER BY id`).all(id) as Row[];
  rows.task_comments = db.prepare('SELECT c.* FROM task_comments c JOIN tasks t ON t.id = c.task_id WHERE t.project_id = ? ORDER BY c.id').all(id) as Row[];
  const kv = db.prepare('SELECT key, value FROM kv WHERE key LIKE ?').all(`%:${id}`) as { key: string; value: string }[];
  return { format: 'selfdrive-project', version: 1, project, rows, kv };
}

/** Adds a project exported elsewhere, at `path` on this machine, stopped. Fails without changing anything on a clash. */
export function importProject(b: ProjectBundle, path: string): string {
  if (b?.format !== 'selfdrive-project' || b.version !== 1) throw new Error('not a SelfDrive project export');
  const id = String(b.project.id);
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) throw new Error('invalid project id');
  if (db.prepare('SELECT 1 FROM projects WHERE id = ?').get(id)) throw new Error(`project ${id} already exists here`);
  // The row is inserted verbatim and toProject() parses these columns for EVERY listing: one unparseable value
  // would make projects.list() throw for the whole daemon, and no API call could undo it. Refuse it up front,
  // as the "fails without changing anything" contract promises.
  for (const col of ['settings', 'planning'] as const) {
    const v = b.project[col];
    if (v == null) continue;
    try {
      JSON.parse(String(v));
    } catch {
      throw new Error(`project ${col} is not valid JSON`);
    }
  }
  const cols = (t: string) => new Set((db.prepare(`PRAGMA table_info(${t})`).all() as Row[]).map((c) => String(c.name)));
  const insert = (t: string, r: Row) => {
    const have = cols(t);
    const keys = Object.keys(r).filter((k) => have.has(k));
    db.prepare(`INSERT INTO ${t} (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => r[k] as any));
  };
  const clash = (t: string, list: Row[]) => {
    const q = db.prepare(`SELECT 1 FROM ${t} WHERE id = ?`);
    const hit = list.find((r) => q.get(r.id as any));
    if (hit) throw new Error(`${t} id ${hit.id} is already used on this machine`);
  };
  db.exec('BEGIN');
  try {
    insert('projects', { ...b.project, path, running: 0, hold: null, last_active_at: Date.now() });
    // tasks first (comments and history point at them), ids kept
    for (const t of ['tasks', 'task_comments', ...OWNED.filter((x) => x !== 'tasks')]) {
      const list = (b.rows[t] ?? []).map((r) => (t === 'task_comments' ? r : { ...r, project_id: id }));
      // tasks and their comments keep their numbers, chat items their (text) ids; other rows are numbered here
      const keep = t === 'tasks' || t === 'task_comments' || t === 'chat';
      if (keep) clash(t, list);
      for (const r of list) {
        const row = keep ? r : (({ id: _id, ...rest }) => rest)(r);
        insert(t, row);
      }
    }
    for (const { key, value } of b.kv ?? []) if (key.endsWith(`:${id}`)) db.prepare('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)').run(key, value);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return id;
}
