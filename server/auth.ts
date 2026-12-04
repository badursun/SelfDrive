import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR } from './config.ts';

/**
 * One password for the whole app, so it can sit behind a tunnel.
 * - The password is set on first visit, and only from this Mac (localhost, no proxy headers).
 * - Login gives an HttpOnly SameSite=Strict session cookie (30 days, survives daemon restarts).
 * - Agents running with bypass permissions are a remote shell: failed logins are rate-limited per IP.
 */
const AUTH_FILE = join(DATA_DIR, 'auth.json');
const COOKIE = 'sd_session';
const SESSION_MS = 30 * 86400_000;
const MIN_LENGTH = 8;

const db = new DatabaseSync(join(DATA_DIR, 'selfdrive.db'));
db.exec(`CREATE TABLE IF NOT EXISTS auth_sessions (
  hash TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ip TEXT
)`);

interface Stored {
  salt: string;
  hash: string;
  N: number;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const derive = (pw: string, salt: string, N: number) => scryptSync(pw, Buffer.from(salt, 'hex'), 64, { N, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }).toString('hex');

function stored(): Stored | null {
  if (!existsSync(AUTH_FILE)) return null;
  try {
    return JSON.parse(readFileSync(AUTH_FILE, 'utf8'));
  } catch {
    return null;
  }
}

export const isConfigured = () => !!stored();

export function setPassword(pw: string) {
  if (typeof pw !== 'string' || pw.length < MIN_LENGTH) throw new Error(`Parola en az ${MIN_LENGTH} karakter olmalı`);
  const salt = randomBytes(16).toString('hex');
  const N = 2 ** 15;
  writeFileSync(AUTH_FILE, JSON.stringify({ salt, N, hash: derive(pw, salt, N) }), { mode: 0o600 });
  // A new password signs everybody out.
  db.exec('DELETE FROM auth_sessions');
}

/** Off the event loop: a flood of wrong passwords must not stall the agents. */
export async function verifyPassword(pw: string): Promise<boolean> {
  const s = stored();
  if (!s || typeof pw !== 'string' || pw.length > 1024) return false;
  const a = await new Promise<Buffer>((ok, fail) =>
    scrypt(pw, Buffer.from(s.salt, 'hex'), 64, { N: s.N, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }, (e, k) => (e ? fail(e) : ok(k))),
  );
  const b = Buffer.from(s.hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Used by scripts/reset-password.mjs: back to first-run setup (localhost only). */
export function clearPassword() {
  if (existsSync(AUTH_FILE)) unlinkSync(AUTH_FILE);
  db.exec('DELETE FROM auth_sessions');
}

// ---------------- request helpers ----------------

export function clientIp(req: IncomingMessage): string {
  const h = req.headers;
  const fwd = (h['cf-connecting-ip'] as string) || ((h['x-forwarded-for'] as string) ?? '').split(',')[0].trim();
  return fwd || req.socket.remoteAddress || '?';
}

/** A request from this Mac itself, not relayed by a tunnel or proxy. */
export function isLocal(req: IncomingMessage): boolean {
  const h = req.headers;
  if (h['x-forwarded-for'] || h['cf-connecting-ip'] || h['x-real-ip'] || h['forwarded']) return false;
  const addr = req.socket.remoteAddress ?? '';
  const host = String(h.host ?? '').replace(/:\d+$/, '');
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(addr) && ['127.0.0.1', 'localhost', '[::1]'].includes(host);
}

/** Browsers send Origin on cross-site requests; it must name this very host (works for tunnels too). */
export function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const o = new URL(origin);
    const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '');
    return o.host === host;
  } catch {
    return false;
  }
}

function cookies(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      // a malformed value (e.g. "%") is skipped, never thrown: this runs in the websocket upgrade too
    }
  }
  return out;
}

export function isAuthenticated(req: IncomingMessage): boolean {
  const token = cookies(req)[COOKIE];
  if (!token || !isConfigured()) return false;
  const row = db.prepare('SELECT expires_at FROM auth_sessions WHERE hash = ?').get(sha(token)) as { expires_at: number } | undefined;
  return !!row && row.expires_at > Date.now();
}

const isHttps = (req: IncomingMessage) => req.headers['x-forwarded-proto'] === 'https' || String(req.headers['cf-visitor'] ?? '').includes('https');

export function sessionCookie(req: IncomingMessage): string {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  db.prepare('INSERT INTO auth_sessions (hash, created_at, expires_at, ip) VALUES (?, ?, ?, ?)').run(sha(token), now, now + SESSION_MS, clientIp(req));
  db.prepare('DELETE FROM auth_sessions WHERE expires_at < ?').run(now);
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}${isHttps(req) ? '; Secure' : ''}`;
}

export function endSession(req: IncomingMessage): string {
  const token = cookies(req)[COOKIE];
  if (token) db.prepare('DELETE FROM auth_sessions WHERE hash = ?').run(sha(token));
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
}

// ---------------- brute-force brake ----------------

const failures = new Map<string, { count: number; until: number }>();
/**
 * The per-IP brake is keyed by a forwarded address that some tunnels let the client choose, so there is also one
 * brake for everybody: more than GLOBAL_MAX wrong passwords in GLOBAL_WINDOW stops all logins until the window clears.
 */
const GLOBAL_MAX = 30;
const GLOBAL_WINDOW = 10 * 60_000;
let recent: number[] = [];

/** Milliseconds this IP (or everybody, under a spray) still has to wait, or 0. */
export function lockedFor(ip: string): number {
  const now = Date.now();
  recent = recent.filter((t) => t > now - GLOBAL_WINDOW);
  const global = recent.length >= GLOBAL_MAX ? recent[0] + GLOBAL_WINDOW - now : 0;
  const f = failures.get(ip);
  return Math.max(global, f && f.until > now ? f.until - now : 0);
}

export function recordFailure(ip: string) {
  recent.push(Date.now());
  const f = failures.get(ip) ?? { count: 0, until: 0 };
  f.count++;
  // bounded: forget the oldest addresses (Map keeps insertion order)
  if (!failures.has(ip) && failures.size >= 5000) failures.delete(failures.keys().next().value!);
  // 5 free tries, then 30 s, 1 min, 2 min ... up to 1 hour.
  if (f.count >= 5) f.until = Date.now() + Math.min(3600_000, 30_000 * 2 ** (f.count - 5));
  failures.set(ip, f);
}

export function recordSuccess(ip: string) {
  failures.delete(ip);
}
