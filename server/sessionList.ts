import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { t } from './i18n.ts';

/** A conversation an agent CLI already has on disk for a folder (including ones made outside SelfDrive). */
export interface SessionInfo {
  id: string;
  title: string | null;
  firstPrompt: string | null;
  lastPrompt: string | null;
  updatedAt: number;
  size: number;
  /** Where it was started: Codex app, Codex CLI, Claude Code, SelfDrive… */
  origin?: string | null;
  archived?: boolean;
  /** Another program (e.g. the Codex app) holds this conversation open right now. */
  openElsewhere?: boolean;
}

/** A prompt line can be larger than the preferred slice; allow one bounded extra window to find its newline. */
const MAX_SLICE_BYTES = 4 * 1024 * 1024;

function readAt(fd: number, position: number, length: number): Buffer {
  const buf = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const n = readSync(fd, buf, read, length - read, position + read);
    if (n <= 0) break;
    read += n;
  }
  return buf.subarray(0, read);
}

function readSlice(path: string, from: 'head' | 'tail', bytes: number): string {
  let fd: number | null = null;
  try {
    const size = statSync(path).size;
    const max = Math.max(bytes, MAX_SLICE_BYTES);
    fd = openSync(path, 'r');
    if (from === 'head') {
      let end = Math.min(size, bytes);
      if (end < size) {
        const probeEnd = Math.min(size, max);
        const probe = readAt(fd, end, probeEnd - end);
        const nl = probe.indexOf(0x0a);
        end = nl >= 0 ? end + nl + 1 : probeEnd;
      }
      return readAt(fd, 0, end).toString('utf8');
    }
    let start = Math.max(0, size - bytes);
    if (start > 0) {
      const scan = Math.min(start, Math.max(0, max - bytes));
      if (scan > 0) {
        const probe = readAt(fd, start - scan, scan);
        for (let i = probe.length - 1; i >= 0; i--) {
          if (probe[i] === 0x0a) {
            start = start - scan + i + 1;
            break;
          }
        }
      }
    }
    return readAt(fd, start, Math.min(size - start, max)).toString('utf8');
  } catch {
    return '';
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

// A head/tail slice may end mid-line, but parse() rejects incomplete JSON. Keeping boundary
// lines avoids dropping a complete final line when the file has no trailing newline.
const lines = (s: string) => s.split('\n').filter(Boolean);
const parse = (l: string) => {
  try {
    return JSON.parse(l);
  } catch {
    return null;
  }
};
const oneLine = (s: string, n = 160) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
};

// Tags the CLI injects as user-type messages; a real prompt may start with '<' (HTML/JSX), so match by name.
const SYNTHETIC = [
  '<local-command-',
  '<command-',
  '<bash-',
  '<system-reminder',
  '<user-prompt-submit-hook',
  '<task-notification',
  '<function_results',
  '<tool_use_error',
];
function userText(e: any): string | null {
  if (e?.type !== 'user' || e.isMeta) return null;
  const c = e.message?.content;
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x: any) => x.type === 'text').map((x: any) => x.text).join(' ') : '';
  if (!text.trim() || SYNTHETIC.some((p) => text.startsWith(p)) || text.startsWith('Caveat:')) return null;
  return text;
}

/**
 * Claude's folder for a project: the path with every character other than a letter or digit (/, ., spaces, ü…)
 * turned into "-". "/Users/me/My Game Studio" → "-Users-me-My-Game-Studio".
 */
export const claudeProjectDir = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, '-');

/** Claude keeps one JSONL per session in ~/.claude/projects/<claudeProjectDir(cwd)>/. */
export function claudeSessions(cwd: string): SessionInfo[] {
  const dir = join(homedir(), '.claude', 'projects', claudeProjectDir(cwd));
  if (!existsSync(dir)) return [];
  const out: SessionInfo[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.jsonl')) continue;
    const path = join(dir, name);
    // A transcript can be removed between the listing and this stat (Claude or a cleanup): skip that one,
    // not the whole picker.
    let st: ReturnType<typeof statSync>;
    try {
      st = statSync(path);
    } catch {
      continue;
    }
    // A real session can be just one short prompt and reply. The content checks below decide whether
    // the transcript has anything to show; only an empty file is useless.
    if (st.size === 0) continue;
    // Files can be hundreds of MB: read only the head (first prompt) and the tail (latest title / prompt).
    let firstPrompt: string | null = null;
    for (const l of lines(readSlice(path, 'head', 512 * 1024))) {
      const t = userText(parse(l));
      if (t) {
        firstPrompt = oneLine(t);
        break;
      }
    }
    let title: string | null = null;
    let lastPrompt: string | null = null;
    const tail = lines(readSlice(path, 'tail', 512 * 1024)).reverse();
    for (const l of tail) {
      const e = parse(l);
      if (!e) continue;
      if (!title && (e.type === 'custom-title' || e.type === 'ai-title' || e.type === 'summary'))
        title = e.customTitle ?? e.aiTitle ?? e.title ?? e.summary ?? null;
      if (!lastPrompt && e.type === 'last-prompt' && typeof e.lastPrompt === 'string') lastPrompt = oneLine(e.lastPrompt);
      if (!lastPrompt) {
        const t = userText(e);
        if (t) lastPrompt = oneLine(t);
      }
      if (title && lastPrompt) break;
    }
    if (!firstPrompt && !lastPrompt) continue; // nothing ever said: not worth resuming
    out.push({ id: name.replace(/\.jsonl$/, ''), title, firstPrompt, lastPrompt, updatedAt: st.mtimeMs, size: st.size });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

const ORIGIN: Record<string, string> = {
  'codex-tui': 'Codex CLI',
  codex_exec: 'codex exec',
  codex_vscode: 'VS Code',
  selfdrive: 'SelfDrive',
};

/** Codex keeps a writer lock per open thread; a lock some process holds means the thread is open there. */
function codexLockHolders(ids: string[]): Set<string> {
  const dir = join(homedir(), '.codex', 'thread-writer-locks');
  const files = ids.map((id) => join(dir, `${id}.lock`)).filter((f) => existsSync(f));
  const held = new Set<string>();
  if (!files.length) return held;
  try {
    // lsof lives in /usr/sbin on macOS and /usr/bin on Linux; resolve it through PATH.
    const out = execFileSync('lsof', ['-F', 'n', ...files], { encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] });
    for (const line of out.split('\n')) if (line.startsWith('n')) held.add(line.slice(1).split('/').pop()!.replace(/\.lock$/, ''));
  } catch (e: any) {
    // lsof exits 1 when no file is open; its stdout still lists the open ones.
    for (const line of String(e?.stdout ?? '').split('\n')) if (line.startsWith('n')) held.add(line.slice(1).split('/').pop()!.replace(/\.lock$/, ''));
  }
  return held;
}

/**
 * Did this Codex conversation run commands in the folder? The Codex app starts conversations in its own folder
 * (~/Documents/Codex/<date>/…) and then works in a project through per-command working directories, written as a
 * path or a file:// URL. Read in chunks, stop at the first hit, remember the answer per file version.
 */
const ranInCache = new Map<string, { version: string; hit: boolean }>();
export function ranIn(rollout: string, cwd: string): boolean {
  let st;
  try {
    st = statSync(rollout);
  } catch {
    return false;
  }
  const version = `${st.size}:${st.mtimeMs}:${cwd}`;
  const cached = ranInCache.get(rollout);
  if (cached?.version === version) return cached.hit;
  const values = [JSON.stringify(cwd).slice(0, -1), JSON.stringify(`file://${encodeURI(cwd)}`).slice(0, -1)];
  // "cwd":"<folder>" or "cwd":"<folder>/sub…" (and the same for "workdir")
  const needles = ['"cwd":', '"workdir":'].flatMap((k) => values.flatMap((v) => [`${k}${v}"`, `${k}${v}/`])).map((n) => Buffer.from(n));
  const overlap = Math.max(...needles.map((n) => n.length));
  let hit = false;
  let fd: number | null = null;
  try {
    fd = openSync(rollout, 'r');
    const buf = Buffer.alloc(8 * 1024 * 1024);
    let pos = 0;
    let carry = 0;
    while (!hit) {
      const n = readSync(fd, buf, carry, buf.length - carry, pos);
      if (n <= 0) break;
      const view = buf.subarray(0, carry + n);
      hit = needles.some((x) => view.indexOf(x) >= 0);
      pos += n;
      carry = Math.min(overlap, view.length);
      view.copy(buf, 0, view.length - carry);
    }
  } catch {
    hit = false;
  } finally {
    if (fd !== null) closeSync(fd);
  }
  ranInCache.set(rollout, { version, hit });
  return hit;
}

/** Codex's own thread index (~/.codex/state_N.sqlite): titles as the app shows them, all dates, archive state. */
function codexSessionsFromState(cwd: string): SessionInfo[] | null {
  const dir = join(homedir(), '.codex');
  let db: string | undefined;
  try {
    db = readdirSync(dir)
      .filter((f) => /^state_\d+\.sqlite$/.test(f))
      .sort((a, b) => Number(b.match(/\d+/)![0]) - Number(a.match(/\d+/)![0]))[0];
  } catch {
    return null; // no Codex folder yet: the rollout scan below is the fallback
  }
  if (!db) return null;
  let conn: DatabaseSync | null = null;
  try {
    conn = new DatabaseSync(join(dir, db), { readOnly: true });
    const rows = conn
      .prepare(
        `SELECT id, name, title, first_user_message, preview, updated_at_ms, updated_at, archived, originator, rollout_path
           FROM threads
          WHERE cwd = ? AND agent_role IS NULL AND COALESCE(source, '') NOT LIKE '{"subagent"%'
          ORDER BY COALESCE(updated_at_ms, updated_at * 1000) DESC LIMIT 300`,
      )
      .all(cwd) as any[];
    // conversations started elsewhere (the Codex app's own folder) that worked in this one; resuming runs them here
    const elsewhere = (
      conn
        .prepare(
          `SELECT id, name, title, first_user_message, preview, updated_at_ms, updated_at, archived, originator, rollout_path
             FROM threads
            WHERE cwd != ? AND agent_role IS NULL AND COALESCE(source, '') NOT LIKE '{"subagent"%'
              AND COALESCE(updated_at_ms, updated_at * 1000) > ?
            ORDER BY COALESCE(updated_at_ms, updated_at * 1000) DESC LIMIT 200`,
        )
        .all(cwd, Date.now() - 90 * 86400_000) as any[]
    ).filter((r) => r.rollout_path && ranIn(r.rollout_path, cwd));
    const startedElsewhere = new Set(elsewhere.map((r) => r.id));
    rows.push(...elsewhere);
    rows.sort((a, b) => (b.updated_at_ms ?? b.updated_at * 1000) - (a.updated_at_ms ?? a.updated_at * 1000));
    const held = codexLockHolders(rows.map((r) => r.id));
    return rows.map((r) => {
      let size = 0;
      try {
        size = statSync(r.rollout_path).size;
      } catch {}
      // An absent originator is no origin at all: concatenating it would turn null into the literal "null".
      const origin: string[] = [];
      if (r.originator) origin.push(/^codex_(work_)?desktop$/.test(r.originator) ? t('Codex uygulaması') : (ORIGIN[r.originator] ?? r.originator));
      if (startedElsewhere.has(r.id)) origin.push(t('başka klasörde başlatılmış'));
      return {
        id: r.id,
        title: r.name || r.title || null,
        firstPrompt: r.first_user_message ? oneLine(r.first_user_message) : null,
        lastPrompt: r.preview ? oneLine(r.preview) : null,
        updatedAt: r.updated_at_ms ?? r.updated_at * 1000,
        size,
        origin: origin.join(' · ') || null,
        archived: !!r.archived,
        openElsewhere: held.has(r.id),
      };
    });
  } catch {
    return null;
  } finally {
    conn?.close();
  }
}

/** Codex sessions for a folder: from Codex's thread index, or by scanning rollouts if that is unavailable. */
export function codexSessions(cwd: string, days = 90): SessionInfo[] {
  const fromState = codexSessionsFromState(cwd);
  // An empty index is not proof there are no conversations: a Codex state reset or a fresh state_N database
  // leaves the old rollouts behind. Fall back to them when the index has no rows, not only when it is unreadable.
  if (fromState && fromState.length) return fromState;
  return codexSessionsFromRollouts(cwd, days);
}

/** Codex sessions live in ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl; the first line names the folder. */
function codexSessionsFromRollouts(cwd: string, days: number): SessionInfo[] {
  const base = join(homedir(), '.codex', 'sessions');
  const out: SessionInfo[] = [];
  for (let back = 0; back < days; back++) {
    const d = new Date(Date.now() - back * 86400_000);
    const dir = join(base, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (!name.startsWith('rollout-') || !name.endsWith('.jsonl')) continue;
      const path = join(dir, name);
      const head = readSlice(path, 'head', 512 * 1024);
      const meta = parse(head.split('\n')[0])?.payload;
      if (!meta || meta.cwd !== cwd || meta.source?.subagent) continue;
      let firstPrompt: string | null = null;
      for (const l of lines(head).slice(1)) {
        const e = parse(l);
        const p = e?.payload;
        if (e?.type === 'response_item' && p?.type === 'message' && p.role === 'user') {
          const t = (p.content ?? []).map((c: any) => c.text ?? '').join(' ');
          if (t.trim() && !t.startsWith('<')) {
            firstPrompt = oneLine(t);
            break;
          }
        }
      }
      let lastPrompt: string | null = null;
      for (const l of lines(readSlice(path, 'tail', 256 * 1024)).reverse()) {
        const e = parse(l);
        const p = e?.payload;
        if (e?.type === 'response_item' && p?.type === 'message' && p.role === 'user') {
          const t = (p.content ?? []).map((c: any) => c.text ?? '').join(' ');
          if (t.trim() && !t.startsWith('<')) {
            lastPrompt = oneLine(t);
            break;
          }
        }
      }
      const st = statSync(path);
      out.push({ id: meta.id, title: null, firstPrompt, lastPrompt, updatedAt: st.mtimeMs, size: st.size });
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}
