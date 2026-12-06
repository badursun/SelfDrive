import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { bus } from './bus.ts';
import * as db from './db.ts';
import { t } from './i18n.ts';
import { usageView } from './usage.ts';

const run = promisify(execFile);

/**
 * "Sabah raporu": what happened in a project over a period, on one page.
 * Built on demand (any period) and once a day at settings.report.time for projects that had activity.
 */
export interface ProjectReport {
  projectId: string;
  projectName: string;
  since: number;
  until: number;
  done: { id: number; title: string; verdict: string | null; ts: number }[];
  rejected: { id: number; title: string; verdict: string; summary: string; ts: number }[];
  blocked: { id: number; title: string; why: string }[];
  inReview: { id: number; title: string }[];
  created: number;
  moved: number;
  asks: { role: string; need: string; createdAt: number }[];
  incidents: { ts: number; type: string; text: string }[];
  commits: { hash: string; subject: string }[];
  diff: { files: number; insertions: number; deletions: number } | null;
  phases: { phase: string; done: number; total: number }[];
  usage: { name: string; windows: { label: string; usedPercent: number }[] }[];
  board: { open: number; doing: number; review: number; blocked: number; done: number; backlog: number };
}

const INCIDENT_TYPES = ['limit', 'watchdog', 'fuse', 'error', 'attention', 'project', 'notice'];
import { phaseOf } from './phases.ts';

/** Does this Git have `--since-as-filter` (Git 2.37+)? Decided once per process; null until a probe was conclusive. */
let sinceAsFilter: boolean | null = null;

async function walkOption(path: string): Promise<'--since-as-filter' | '--since' | null> {
  if (sinceAsFilter === null) {
    const probe = (opt: string) => run('git', ['-C', path, 'log', '-n', '0', `${opt}=@1`], { timeout: 10_000 });
    try {
      await probe('--since-as-filter');
      sinceAsFilter = true;
    } catch (err) {
      // Unsupported only when the option alone makes a normal exit fail; anything else is the repo's or Git's own error.
      if (typeof (err as { code?: unknown }).code !== 'number') return '--since';
      try {
        await probe('--since');
      } catch {
        return null;
      }
      sinceAsFilter = false;
    }
  }
  return sinceAsFilter ? '--since-as-filter' : '--since';
}

/** execFile's own timeout: newer Node sets timedOut; Node 24 marks the child it killed with killSignal (SIGTERM). */
const timedOut = (err: unknown) => {
  const e = err as { timedOut?: boolean; killed?: boolean; signal?: string | null };
  return e.timedOut === true || (e.killed === true && e.signal === 'SIGTERM');
};

async function gitLog(path: string, walk: string, after: string, before: string) {
  const { stdout } = await run('git', ['-C', path, 'log', `${walk}=${after}`, `--until=${before}`, '--no-merges', '-n', '60', '--pretty=format:%h\t%s'], { timeout: 10_000 });
  const commits = stdout
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [hash, ...rest] = l.split('\t');
      return { hash, subject: rest.join('\t') };
    });
  const { stdout: stat } = await run('git', ['-C', path, 'log', `${walk}=${after}`, `--until=${before}`, '--no-merges', '--shortstat', '--pretty=format:'], { timeout: 10_000 });
  let files = 0,
    insertions = 0,
    deletions = 0;
  for (const m of stat.matchAll(/(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/g)) {
    files += Number(m[1]);
    insertions += Number(m[2] ?? 0);
    deletions += Number(m[3] ?? 0);
  }
  return { commits, diff: commits.length ? { files, insertions, deletions } : null };
}

async function gitSince(path: string, since: number, until: number) {
  // Git dates are whole seconds and --since/--until are both inclusive. The report window is (since, until] like task
  // history, so a commit at second s belongs here when since < s*1000 <= until; adjacent reports never share one.
  const after = `@${Math.floor(since / 1000) + 1}`;
  const before = `@${Math.floor(until / 1000)}`;
  // --since stops at the first commit older than the window, so in-window commits behind a skewed clock went missing;
  // --since-as-filter walks the whole history instead (git-log(1)). List and stats always come from one walk.
  const walk = await walkOption(path);
  if (!walk) return { commits: [], diff: null };
  try {
    return await gitLog(path, walk, after, before);
  } catch (err) {
    // A full walk too long for the timeout falls back to the previous, stopping walk (which may miss skewed commits).
    if (walk === '--since-as-filter' && timedOut(err)) {
      try {
        return await gitLog(path, '--since', after, before);
      } catch {}
    }
    return { commits: [], diff: null };
  }
}

/** Internal event lines (English) as short sentences (interface language) for the report; null = not worth a line. */
function incidentTr(line: string): string | null {
  const rules: [RegExp, string | ((m: RegExpMatchArray) => string) | null][] = [
    [/^paused: every agent stopped at a safe point/, null],
    [/^project resumed$/, null],
    [/^resumed by the user after (.+)$/, (m) => t('Sen devam ettirdin ({duration} duraklamadan sonra)', { duration: m[1] })],
    [/^resumed automatically after (.+)$/, (m) => t('Kendiliğinden devam etti ({duration} sonra)', { duration: m[1] })],
    [/^automatic resume/, null],
    [/^resumed after a safe restart/, t('Güvenli yeniden başlatmadan sonra devam etti')],
    [/^paused \(user\)|^paused by the user/, t('Sen duraklattın')],
    [/^paused \((limit|memory)\)(?:.*?— (.*))?/, (m) => m[2] ?? (m[1] === 'limit' ? t('Kullanım limiti: duraklatıldı') : t('Bellek baskısı: duraklatıldı'))],
    [/^pause forced/, t('Duraklatma zorlandı (turlar kesildi)')],
    [/^project paused; pending messages are kept/, t('Ajanlar kapatıldı')],
    [/^autopilot paused: (\d+) automatic wake-ups.*fuse (\d+)/, (m) => t('Sigorta attı: {n} otomatik uyandırma (sınır {limit}), otopilot kapandı', { n: m[1], limit: m[2] })],
    [/^user reset the fuse/, t('Sigortayı sıfırladın')],
    [/^user removed the fuse/, t('Sigorta sınırını kaldırdın')],
    [/^(\w+) needs you: (.*)/, (m) => `${m[2]}`],
    [/^(\w+): (.*) → resume at .*/, (m) => `${m[2]}`],
  ];
  for (const [re, out] of rules) {
    const m = line.match(re);
    if (m) return out === null ? null : typeof out === 'string' ? out : out(m);
  }
  return line.slice(0, 220);
}

export async function buildReport(projectId: string, since: number, until = Date.now()): Promise<ProjectReport> {
  const p = db.projects.get(projectId);
  if (!p) throw new Error('project not found');
  const hist = db.history.since(projectId, since, 5000, undefined, until);
  const tasks = db.tasks.list(projectId);
  const lastVerdict = (id: number) => hist.find((h) => h.kind === 'verdict' && h.taskId === id);

  const doneIds = new Set<number>();
  const done: ProjectReport['done'] = [];
  for (const h of hist) if (h.kind === 'status' && h.to === 'done' && !doneIds.has(h.taskId)) {
    doneIds.add(h.taskId);
    done.push({ id: h.taskId, title: h.title, verdict: lastVerdict(h.taskId)?.to ?? null, ts: h.ts });
  }
  // One row per task, like `done`: `hist` is newest first, so the first match carries the newest rejection.
  // (A task reworked and sent back twice is still one task that came back — the UI counts these.)
  const rejectedIds = new Set<number>();
  const rejected: ProjectReport['rejected'] = [];
  for (const h of hist)
    if (h.kind === 'verdict' && (h.to === 'fail' || h.to === 'needs_evidence') && !rejectedIds.has(h.taskId)) {
      rejectedIds.add(h.taskId);
      rejected.push({ id: h.taskId, title: h.title, verdict: h.to!, summary: (h.text ?? '').slice(0, 300), ts: h.ts });
    }
  const blocked = tasks
    .filter((t) => t.status === 'blocked')
    .map((t) => {
      const last = db.tasks.comments(t.id).at(-1);
      return { id: t.id, title: t.title, why: (last?.text ?? '').replace(/\s+/g, ' ').slice(0, 240) };
    })
    .slice(0, 30);
  // Window and types are applied in the query, before the candidate cap: newer events must not crowd out this period.
  const events = db.events.window(projectId, since, until, INCIDENT_TYPES, 2000);
  const incidents = events
    .map((e) => ({ ts: e.ts, type: e.type, text: incidentTr(e.text) }))
    .filter((e): e is { ts: number; type: string; text: string } => !!e.text)
    .slice(-40);
  const git = await gitSince(p.path, since, until);
  const phaseMap = new Map<string, { done: number; total: number }>();
  for (const t of tasks) {
    const ph = phaseOf(t.title);
    if (!ph) continue;
    const e = phaseMap.get(ph) ?? { done: 0, total: 0 };
    e.total++;
    if (t.status === 'done') e.done++;
    phaseMap.set(ph, e);
  }
  const count = (s: string) => tasks.filter((t) => t.status === s).length;
  return {
    projectId,
    projectName: p.name,
    since,
    until,
    done,
    rejected,
    blocked,
    inReview: tasks.filter((t) => t.status === 'review').map((t) => ({ id: t.id, title: t.title })),
    created: hist.filter((h) => h.kind === 'created').length,
    moved: hist.filter((h) => h.kind === 'status').length,
    asks: db.attention.open(projectId).map((a) => ({ role: a.role, need: a.need, createdAt: a.createdAt })),
    incidents,
    ...git,
    phases: [...phaseMap].map(([phase, v]) => ({ phase, ...v })).sort((a, b) => a.phase.localeCompare(b.phase, 'en', { numeric: true })),
    usage: usageView().map((u) => ({ name: u.name, windows: u.windows.map((w) => ({ label: w.label, usedPercent: w.usedPercent })) })),
    board: {
      open: tasks.length - count('done'),
      doing: count('in_progress'),
      review: count('review'),
      blocked: count('blocked'),
      done: count('done'),
      backlog: count('backlog'),
    },
  };
}

/** Stored daily reports (newest first), per project. */
export interface StoredReport {
  id: string;
  at: number;
  seen: boolean;
  report: ProjectReport;
}
const key = (id: string) => `reports:${id}`;
export const storedReports = (projectId: string) => db.kv.get<StoredReport[]>(key(projectId)) ?? [];
export function markSeen(projectId: string, id: string) {
  db.kv.set(
    key(projectId),
    storedReports(projectId).map((r) => (r.id === id ? { ...r, seen: true } : r)),
  );
}

async function daily() {
  const cfg = db.globalSettings.get().report;
  if (!cfg.enabled) return;
  const [h, m] = cfg.time.split(':').map(Number);
  const now = new Date();
  const due = new Date(now);
  due.setHours(h, m, 0, 0);
  if (now < due) return;
  const stamp = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`;
  for (const p of db.projects.list()) {
    const checkedKey = `reportChecked:${p.id}`;
    const checkedFor = `${stamp} ${cfg.time}`;
    if (db.kv.get<string>(checkedKey) === checkedFor) continue;
    const list = storedReports(p.id);
    if (list.some((r) => r.id === stamp)) {
      db.kv.set(checkedKey, checkedFor);
      continue;
    }
    const since = list[0]?.report.until ?? due.getTime() - 24 * 3600_000;
    const r = await buildReport(p.id, since, Date.now());
    // Checked for this morning even when nothing happened: without this marker an idle project is rebuilt
    // every minute for the rest of the day (and a --since-as-filter walk reads its whole git history).
    db.kv.set(checkedKey, checkedFor);
    // Nothing happened: no report (an idle project should not nag every morning). A created task is
    // activity too, even when it was not moved in this window.
    if (!r.created && !r.done.length && !r.rejected.length && !r.moved && !r.incidents.length && !r.commits.length) continue;
    // Re-read after the await: markSeen may have written the list meanwhile, and the snapshot would undo it.
    const fresh = storedReports(p.id);
    if (fresh.some((x) => x.id === stamp)) continue;
    db.kv.set(key(p.id), [{ id: stamp, at: Date.now(), seen: false, report: r }, ...fresh].slice(0, 14));
    bus.send({ type: 'report', projectId: p.id, id: stamp, title: t('{project}: sabah raporu hazır', { project: p.name }), summary: t('{done} görev bitti · {blocked} engelli · {asks} karar bekliyor', { done: r.done.length, blocked: r.blocked.length, asks: r.asks.length }) });
  }
}

let timer: NodeJS.Timeout | null = null;
export function startReports() {
  if (timer) return;
  const loop = () => void daily().catch((e) => console.error('[report]', e)).finally(() => (timer = setTimeout(loop, 60_000)));
  timer = setTimeout(loop, 15_000);
}
