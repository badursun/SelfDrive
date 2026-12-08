import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { SubagentEvent } from '../agents/base.ts';
import type { ChatItem, Role } from '../types.ts';
import { chatItem } from '../agents/base.ts';
import { exitFromOutput } from '../verify.ts';

const SESSIONS = join(homedir(), '.codex', 'sessions');

interface Tracked {
  path: string;
  id: string;
  kind: 'main' | 'sub';
  offset: number;
  partial: string;
}

/**
 * The Codex TUI tells us little (notify only says "turn complete"), but it writes every session to
 * ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl. Subagent sessions carry
 * source.subagent.thread_spawn.parent_thread_id, so we can follow the developer's subagents and its
 * context usage by tailing those files.
 */
export class CodexRolloutWatcher {
  private seen = new Set<string>();
  private tracked = new Map<string, Tracked>();
  private subIds = new Set<string>();
  private calls = new Map<string, { name: string; detail: string }>();
  private mainId: string | null;
  /** Date folder of a resumed session found outside today/yesterday; searched once, then reused. */
  private knownDir: string | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private opts: {
      cwd: string;
      since: number;
      knownId: string | null;
      onMain: (id: string) => void;
      onContext: (used: number, window: number | null) => void;
      onSubagent: (ev: SubagentEvent) => void;
      onToolDone?: (t: { name: string; detail: string; output: string; ok: boolean | null; files: string[] }) => void;
    },
  ) {
    this.mainId = opts.knownId;
  }

  start() {
    this.scan();
    this.timer = setInterval(() => this.scan(), 2000);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private dirs(): string[] {
    const out: string[] = [];
    for (const back of [0, 1]) {
      const d = new Date(Date.now() - back * 86400_000);
      const p = join(SESSIONS, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
      if (existsSync(p)) out.push(p);
    }
    // A resumed session keeps the date folder it started in, which may be years old. Locate it once.
    if (this.knownDir && existsSync(this.knownDir)) {
      if (!out.includes(this.knownDir)) out.push(this.knownDir);
    } else if (this.opts.knownId) {
      const found = this.findKnownDir(this.opts.knownId);
      if (found) {
        this.knownDir = found;
        if (!out.includes(found)) out.push(found);
      }
    }
    return out;
  }

  private findKnownDir(id: string): string | null {
    if (!existsSync(SESSIONS)) return null;
    const hit: { dir: string | null } = { dir: null };
    const walk = (dir: string, depth: number) => {
      if (hit.dir || depth > 3) return;
      let names: string[];
      try {
        names = readdirSync(dir);
      } catch {
        return;
      }
      for (const name of names) {
        if (hit.dir) return;
        const full = join(dir, name);
        if (depth < 3) {
          if (/^\d{4}$/.test(name) || /^\d{2}$/.test(name)) walk(full, depth + 1);
        } else if (name.startsWith('rollout-') && name.includes(id) && name.endsWith('.jsonl')) {
          hit.dir = dir;
          return;
        }
      }
    };
    walk(SESSIONS, 0);
    return hit.dir;
  }

  private scan() {
    try {
      for (const dir of this.dirs())
        for (const name of readdirSync(dir)) {
          if (!name.startsWith('rollout-') || !name.endsWith('.jsonl')) continue;
          const path = join(dir, name);
          if (this.seen.has(path) || this.tracked.has(path)) continue;
          this.inspect(path, name);
        }
      for (const t of this.tracked.values()) this.tail(t);
    } catch {
      /* the sessions folder may not exist yet */
    }
  }

  private inspect(path: string, name: string) {
    let mtime = 0;
    try {
      mtime = statSync(path).mtimeMs;
    } catch {
      return;
    }
    const isKnown = !!this.mainId && name.includes(this.mainId);
    if (!isKnown && mtime < this.opts.since - 5000) {
      this.seen.add(path);
      return;
    }
    const meta = readFirstLine(path)?.payload;
    if (!meta) return; // still being written; try again next scan
    const spawn = meta.source?.subagent?.thread_spawn;
    if (spawn) {
      const parent = spawn.parent_thread_id;
      if (parent && (parent === this.mainId || this.subIds.has(parent))) {
        this.subIds.add(meta.id);
        this.tracked.set(path, { path, id: meta.id, kind: 'sub', offset: 0, partial: '' });
        this.opts.onSubagent({
          kind: 'start',
          agentId: meta.id,
          agentType: spawn.agent_role || spawn.agent_nickname || 'subagent',
          transcriptPath: path,
        });
      } else if (Date.now() - mtime > 10 * 60_000 || (this.mainId && parent !== this.mainId && !this.subIds.has(parent))) {
        // Someone else's subagent (or one whose parent we will never learn).
        if (this.mainId) this.seen.add(path);
      }
      return;
    }
    if (isKnown || (!this.mainId && meta.cwd === this.opts.cwd && Date.parse(meta.timestamp) >= this.opts.since - 5000)) {
      this.mainId = meta.id;
      this.tracked.set(path, { path, id: meta.id, kind: 'main', offset: 0, partial: '' });
      this.opts.onMain(meta.id);
      return;
    }
    this.seen.add(path);
  }

  private tail(t: Tracked) {
    let fd: number | null = null;
    try {
      const size = statSync(t.path).size;
      // A truncated/rotated file can be reused at the same path. Its old offset no longer describes the bytes now
      // on disk; start again instead of silently skipping the new content forever.
      if (size < t.offset) {
        t.offset = 0;
        t.partial = '';
      }
      if (size <= t.offset) return;
      fd = openSync(t.path, 'r');
      const buf = Buffer.alloc(Math.min(size - t.offset, 4 * 1024 * 1024));
      const n = readSync(fd, buf, 0, buf.length, t.offset);
      const bytes = buf.subarray(0, n);
      // A read can end inside a multi-byte character. Decoding those bytes now would turn the character into
      // U+FFFD in this chunk and again in the next, corrupting the line (or making it unparseable). Hold the
      // incomplete tail back and prepend it to the next read, so it is decoded once, whole.
      let cut = bytes.length;
      while (cut > 0 && bytes.length - cut < 3 && (bytes[cut - 1] & 0xc0) === 0x80) cut--;
      if (cut > 0 && bytes[cut - 1] >= 0xc0) {
        const need = bytes[cut - 1] >= 0xf0 ? 4 : bytes[cut - 1] >= 0xe0 ? 3 : 2;
        if (bytes.length - cut + 1 < need) cut--;
      }
      const read = bytes.subarray(0, cut);
      // Nothing decodable (cut 0) is not held back: the offset must move, or the same bytes would be retried forever.
      const advance = cut > 0 ? cut : bytes.length;
      // The held-back bytes are read again next time: the offset only advances past what was decoded.
      t.offset += advance;
      const text = t.partial + (cut > 0 ? read : bytes).toString('utf8');
      const lines = text.split('\n');
      t.partial = lines.pop() ?? '';
      for (const line of lines) {
        if (!line) continue;
        let e: any;
        try {
          e = JSON.parse(line);
        } catch {
          continue;
        }
        this.onEntry(t, e);
      }
    } catch {
    } finally {
      if (fd !== null) closeSync(fd);
    }
  }

  private onEntry(t: Tracked, e: any) {
    const p = e.payload ?? {};
    if (t.kind === 'main') {
      if (e.type === 'response_item' && (p.type === 'function_call' || p.type === 'custom_tool_call')) {
        let detail = String(p.arguments ?? p.input ?? '');
        try {
          const a = JSON.parse(detail);
          detail = Array.isArray(a.command) ? a.command.join(' ') : (a.cmd ?? a.command ?? detail);
        } catch {}
        this.calls.set(p.call_id, { name: /shell|exec/.test(p.name ?? '') ? 'shell' : (p.name ?? 'tool'), detail: String(detail).slice(0, 500) });
      } else if (e.type === 'response_item' && (p.type === 'function_call_output' || p.type === 'custom_tool_call_output')) {
        const c = this.calls.get(p.call_id);
        this.calls.delete(p.call_id);
        const out = typeof p.output === 'string' ? p.output : JSON.stringify(p.output ?? '');
        if (c) this.opts.onToolDone?.({ name: c.name, detail: c.detail, output: out.slice(-3000), ok: exitFromOutput(out), files: [] });
      }
      if (e.type === 'event_msg' && p.type === 'token_count' && p.info) {
        const used = p.info.last_token_usage?.input_tokens ?? 0;
        this.opts.onContext(used, p.info.model_context_window ?? null);
      }
      return;
    }
    if (e.type === 'response_item' && (p.type === 'function_call' || p.type === 'custom_tool_call'))
      this.opts.onSubagent({ kind: 'tool', agentId: t.id, tool: p.name ?? 'tool' });
    else if (e.type === 'event_msg' && p.type === 'task_complete')
      this.opts.onSubagent({ kind: 'stop', agentId: t.id, lastMessage: p.last_agent_message ?? null, transcriptPath: t.path });
  }
}

function readFirstLine(path: string): any | null {
  let fd: number | null = null;
  try {
    fd = openSync(path, 'r');
    // session_meta carries the base instructions, so the first line can be long.
    let acc = '';
    const buf = Buffer.alloc(256 * 1024);
    let pos = 0;
    for (let i = 0; i < 40; i++) {
      const n = readSync(fd, buf, 0, buf.length, pos);
      if (n <= 0) return null;
      pos += n;
      acc += buf.subarray(0, n).toString('utf8');
      const nl = acc.indexOf('\n');
      if (nl >= 0) return JSON.parse(acc.slice(0, nl));
    }
  } catch {
  } finally {
    if (fd !== null) closeSync(fd);
  }
  return null;
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + ' …' : s);

/** A Codex rollout as chat items (for the subagent viewer). */
export function parseCodexRollout(path: string, role: Role): ChatItem[] {
  const out: ChatItem[] = [];
  const calls = new Map<string, ChatItem>();
  let text = '';
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return out;
  }
  for (const line of text.split('\n')) {
    if (!line) continue;
    let e: any;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.type !== 'response_item') continue;
    const p = e.payload ?? {};
    const ts = e.timestamp ? Date.parse(e.timestamp) : Date.now();
    if (p.type === 'message') {
      const body = (p.content ?? []).map((c: any) => c.text ?? '').join('\n').trim();
      if (!body || p.role === 'developer' || body.startsWith('<environment_context>')) continue;
      out.push(chatItem(role, p.role === 'assistant' ? 'agent' : 'user', body, { ts, from: role }));
    } else if (p.type === 'function_call' || p.type === 'custom_tool_call') {
      const isShell = /shell|exec_command/.test(p.name ?? '');
      let args = p.arguments ?? p.input ?? '';
      let title = p.name;
      if (isShell) {
        try {
          const a = JSON.parse(args);
          title = Array.isArray(a.command) ? a.command.join(' ') : (a.cmd ?? a.command ?? p.name);
          args = '';
        } catch {}
      }
      const item = chatItem(role, isShell ? 'command' : 'tool', clip(String(args), 1500), { ts, title, status: 'running' });
      calls.set(p.call_id ?? item.id, item);
      out.push(item);
    } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
      const item = calls.get(p.call_id);
      const o = typeof p.output === 'string' ? p.output : JSON.stringify(p.output ?? '');
      if (item) Object.assign(item, { text: clip(o, 3000), status: exitFromOutput(o) === false ? 'error' : 'ok' });
    }
  }
  return out;
}
