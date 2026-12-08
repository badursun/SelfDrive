import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveBin } from './adapters/registry.ts';
import { bus } from './bus.ts';
import * as db from './db.ts';
import { agentEnv } from './env.ts';
import { signalChild } from './childSignal.ts';

const run = promisify(execFile);

/**
 * Subscription usage per AI, as the CLIs report it:
 *  - Claude: the 5-hour and weekly windows from the statusLine JSON (rate_limits.five_hour / seven_day; only while a
 *    Claude TUI agent runs, the last values are kept), and the login end date from `claude auth status`.
 *  - Codex: account/rateLimits/read on a short-lived `codex app-server`, every 5 minutes (no agent needed).
 * Neither CLI reports a monthly window.
 */
export interface UsageWindow {
  key: string;
  label: string;
  usedPercent: number;
  /** ms */
  resetsAt: number | null;
  windowMins: number | null;
}
export interface ProviderUsage {
  provider: 'claude' | 'codex';
  name: string;
  windows: UsageWindow[];
  updatedAt: number;
  plan?: string | null;
  /** Claude login: latest expected end (ms). */
  loginExpiresAt?: number | null;
  /** A limit was hit; work resumes after this (ms). */
  limitedUntil?: number | null;
}

const state = new Map<string, ProviderUsage>(Object.entries(db.kv.get<Record<string, ProviderUsage>>('usage') ?? {}));

function save(u: ProviderUsage) {
  const prev = state.get(u.provider);
  state.set(u.provider, { ...prev, ...u });
  db.kv.set('usage', Object.fromEntries(state));
  bus.send({ type: 'usage', usage: usageView() });
}

export const usageView = (): ProviderUsage[] => [...state.values()].sort((a, b) => a.provider.localeCompare(b.provider));

const LABEL: Record<number, string> = { 300: '5 saat', 10080: 'Haftalık', 1440: 'Günlük', 43200: 'Aylık' };
const label = (mins: number | null, fallback: string) => (mins && LABEL[mins]) || (mins ? `${Math.round(mins / 60)} saat` : fallback);

/** From a Claude statusLine payload. */
export function updateClaudeFromStatusline(rl: any) {
  if (!rl || typeof rl !== 'object') return;
  const windows: UsageWindow[] = [];
  for (const [key, mins, name] of [
    ['five_hour', 300, '5 saat'],
    ['seven_day', 10080, 'Haftalık'],
  ] as const) {
    const w = rl[key];
    if (w && typeof w.used_percentage === 'number')
      windows.push({ key, label: name, usedPercent: w.used_percentage, resetsAt: w.resets_at ? w.resets_at * 1000 : null, windowMins: mins });
  }
  if (!windows.length) return;
  const prev = state.get('claude');
  const same = prev && JSON.stringify(prev.windows) === JSON.stringify(windows);
  if (same && Date.now() - prev.updatedAt < 60_000) return; // statusline fires often
  save({ provider: 'claude', name: 'Claude', windows, updatedAt: Date.now() });
}

function fromCodexSnapshot(snap: any): UsageWindow[] {
  const out: UsageWindow[] = [];
  for (const key of ['primary', 'secondary'] as const) {
    const w = snap?.[key];
    if (w && typeof w.usedPercent === 'number')
      out.push({
        key,
        label: label(w.windowDurationMins ?? null, key === 'primary' ? 'Birincil' : 'İkincil'),
        usedPercent: w.usedPercent,
        resetsAt: w.resetsAt ? w.resetsAt * 1000 : null,
        windowMins: w.windowDurationMins ?? null,
      });
  }
  return out;
}

/** From a Codex RateLimitSnapshot (account/rateLimits/read or the account/rateLimits/updated notification). */
export function updateCodex(snap: any) {
  const windows = fromCodexSnapshot(snap);
  if (!windows.length) return;
  save({ provider: 'codex', name: 'Codex', windows, updatedAt: Date.now(), plan: snap?.planType ?? null });
}

async function pollCodex() {
  const bin = resolveBin('codex');
  if (!bin) return;
  await new Promise<void>((resolve) => {
    const p = spawn(bin, ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'], env: agentEnv() });
    let buf = '';
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      signalChild(p);
      // A CLI that ignores (or defers) SIGTERM must not be abandoned: the poll has given up and the next
      // poll is five minutes away, so a server that stays behind leaks one process per cycle.
      const kill = setTimeout(() => {
        signalChild(p, 'SIGKILL');
      }, 3000);
      if (p.exitCode !== null) clearTimeout(kill);
      else p.once('exit', () => clearTimeout(kill));
      resolve();
    };
    const timer = setTimeout(done, 20_000);
    p.stdout.on('data', (d) => {
      buf += d;
      for (let n; (n = buf.indexOf('\n')) >= 0; ) {
        const line = buf.slice(0, n);
        buf = buf.slice(n + 1);
        try {
          const m = JSON.parse(line);
          if (m.id === 1) {
            p.stdin.write(JSON.stringify({ method: 'initialized' }) + '\n');
            p.stdin.write(JSON.stringify({ id: 2, method: 'account/rateLimits/read', params: {} }) + '\n');
          } else if (m.id === 2) {
            if (m.result?.rateLimits) updateCodex(m.result.rateLimits);
            clearTimeout(timer);
            done();
          }
        } catch {}
      }
    });
    p.on('error', () => (clearTimeout(timer), resolve()));
    // The codex CLI can die mid-poll (killed, upgraded, crashed): writing to its stdin then fails with EPIPE.
    // An unhandled 'error' on that stream would take the whole daemon down, so it is caught here and the poll ends.
    p.stdin.on('error', () => {
      clearTimeout(timer);
      done();
    });
    p.stdin.write(JSON.stringify({ id: 1, method: 'initialize', params: { clientInfo: { name: 'selfdrive-usage', title: null, version: '1' }, capabilities: null } }) + '\n');
  });
}

async function pollClaudeAuth() {
  const bin = resolveBin('claude');
  if (!bin) return;
  try {
    const { stdout } = await run(bin, ['auth', 'status'], { env: agentEnv(), timeout: 20_000 });
    const j = JSON.parse(stdout);
    const exp = j.loginExpiresAt ? Date.parse(j.loginExpiresAt) || Number(j.loginExpiresAt) * (j.loginExpiresAt < 1e12 ? 1000 : 1) : null;
    const prev = state.get('claude');
    save({ provider: 'claude', name: 'Claude', windows: prev?.windows ?? [], updatedAt: prev?.updatedAt ?? Date.now(), loginExpiresAt: exp });
  } catch {
    /* not logged in or older CLI: nothing to show */
  }
}

/** A limit was hit: remember until when (shown on the bars). */
export function markLimited(provider: 'claude' | 'codex', until: number | null) {
  const prev = state.get(provider);
  // The expiry only moves later: two windows can be exhausted at once and the CLI names whichever it
  // noticed, so an earlier reset must not shorten the wait. The project's pause keeps the later reset
  // too (an existing limit only moves when this reset is later), and the bars read this value.
  const known = prev?.limitedUntil ?? null;
  const limitedUntil = until == null ? known : known == null ? until : Math.max(known, until);
  save({ provider, name: provider === 'claude' ? 'Claude' : 'Codex', windows: prev?.windows ?? [], updatedAt: prev?.updatedAt ?? Date.now(), limitedUntil });
}

/** Best guess of when a hit limit lifts: the reset of a window that is (nearly) full. */
export function guessReset(provider: 'claude' | 'codex'): number | null {
  const w = state.get(provider)?.windows.filter((x) => x.usedPercent >= 98 && x.resetsAt && x.resetsAt > Date.now());
  return w?.length ? Math.max(...w.map((x) => x.resetsAt!)) : null;
}

let started = false;
export function startUsage() {
  if (started) return;
  started = true;
  const loopCodex = () => void pollCodex().finally(() => setTimeout(loopCodex, 5 * 60_000));
  const loopAuth = () => void pollClaudeAuth().finally(() => setTimeout(loopAuth, 6 * 3600_000));
  setTimeout(loopCodex, 3_000);
  setTimeout(loopAuth, 5_000);
}

/** "resets 3:45pm", "resets Mon 12:00am", "try again at 3:45 PM" -> the next such moment (local time), in ms. */
export function parseResetText(text: string, now = new Date()): number | null {
  const m = text.match(/(?:resets?|try again(?: at)?|available again(?: at)?)\s+(?:at\s+)?(?:(mon|tue|wed|thu|fri|sat|sun)\w*\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (!m) return null;
  let h = Number(m[2]) % 24;
  const min = Number(m[3] ?? 0);
  const ap = m[4]?.toLowerCase();
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  const t = new Date(now);
  t.setSeconds(0, 0);
  t.setHours(h, min);
  if (m[1]) {
    const want = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(m[1].slice(0, 3).toLowerCase());
    let add = (want - t.getDay() + 7) % 7;
    if (add === 0 && t <= now) add = 7;
    t.setDate(t.getDate() + add);
  } else if (t <= now) t.setDate(t.getDate() + 1);
  return t.getTime();
}
