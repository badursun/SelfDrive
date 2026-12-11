import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest, type IncomingMessage, type RequestListener, type Server, type ServerResponse } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { hostname } from 'node:os';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import { promisify } from 'node:util';
import express, { type NextFunction, type Request, type Response } from 'express';
import { WebSocket } from 'ws';
import { DATA_DIR, PORT, ROOT } from './config.ts';
import { build } from './selfUpdate.ts';
import { t } from './i18n.ts';

/**
 * Several machines, one screen.
 *
 * Every SelfDrive is a node; any node can show and drive the others it is paired with.
 * - Pairing: node A shows a short one-time code (10 min, 5 tries); node B sends it with A's address.
 *   Both sides then hold a long token for calling the other (the issuer keeps only its hash).
 * - Transport: Tailscale by default (a second listener on the tailnet IP that serves /mesh/* only),
 *   or the internet: the user's own https tunnel to this machine (the main listener serves /mesh/* too).
 * - The browser never talks to another machine: /m/<peer>/api/* and /m/<peer>/ws go to this daemon,
 *   which forwards them with the peer token. The web app is the same; only its base path changes.
 */

const NODE_FILE = join(DATA_DIR, 'node.json');
const PEERS_FILE = join(DATA_DIR, 'peers.json');
export const MESH_PROTO = 1;
const VERSION: string = (() => {
  try {
    return JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
  } catch {
    return '0';
  }
})();

export type Via = 'tailscale' | 'internet' | 'local';

export interface NodeInfo {
  id: string;
  name: string;
  /** Accept other machines (pairing and their requests). Off until the user turns it on. */
  enabled: boolean;
  /** This machine's own https address on the internet (the user's tunnel), told to peers when pairing. */
  publicUrl: string | null;
}

export interface Peer {
  id: string;
  name: string;
  /** Where we reach it; null = it can reach us but we cannot reach it (one-way). */
  url: string | null;
  via: Via;
  /** Token we send when calling it. */
  token: string | null;
  /** Hash of the token it sends when calling us. */
  grant: string;
  addedAt: number;
  version?: string;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const read = <T>(f: string, d: T): T => {
  try {
    return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : d;
  } catch {
    return d;
  }
};

export function node(): NodeInfo {
  const n = read<Partial<NodeInfo>>(NODE_FILE, {});
  if (n.id && n.name) return { enabled: false, publicUrl: null, ...n } as NodeInfo;
  const fresh: NodeInfo = { id: randomUUID(), name: niceHost(), enabled: false, publicUrl: null, ...n };
  writeFileSync(NODE_FILE, JSON.stringify(fresh, null, 2), { mode: 0o600 });
  return fresh;
}
export function saveNode(patch: Partial<Pick<NodeInfo, 'name' | 'enabled' | 'publicUrl'>>) {
  const n = { ...node(), ...patch };
  if (typeof n.name !== 'string' || !n.name.trim()) throw new Error(t('Makine adı boş olamaz'));
  n.name = n.name.trim().slice(0, 40);
  if (n.publicUrl) n.publicUrl = checkUrl(n.publicUrl, 'internet');
  writeFileSync(NODE_FILE, JSON.stringify(n, null, 2), { mode: 0o600 });
  void syncListener();
  return n;
}
const niceHost = () => hostname().replace(/\.local$/, '').replace(/[-_]/g, ' ').slice(0, 40) || 'Bu makine';

export const peers = () => read<Peer[]>(PEERS_FILE, []);
const savePeers = (list: Peer[]) => writeFileSync(PEERS_FILE, JSON.stringify(list, null, 2), { mode: 0o600 });
export const peer = (id: string) => peers().find((p) => p.id === id);

/** The peer a request comes from, by its token (header x-selfdrive-peer). */
export function peerOf(req: IncomingMessage): Peer | null {
  if (!node().enabled) return null;
  const tok = String(req.headers['x-selfdrive-peer'] ?? '');
  if (tok.length < 20) return null;
  const h = Buffer.from(sha(tok), 'hex');
  for (const p of peers()) {
    const g = Buffer.from(p.grant, 'hex');
    if (g.length === h.length && timingSafeEqual(g, h)) return p;
  }
  return null;
}

// ---------------- addresses ----------------

const isTailnetHost = (h: string) => /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(h) || /^fd7a:115c:a1e0:/i.test(h.replace(/^\[|\]$/g, '')) || h.endsWith('.ts.net');
// URL.hostname keeps 127.0.0.2 as-is and normalises 127.1 / 2130706433 to 127.0.0.1, and IPv4-mapped
// loopback to [::ffff:7f00:x]. A fixed list left most of 127.0.0.0/8 able to point us at our own ports.
const isLoopback = (h: string) =>
  h === 'localhost' || /^127\./.test(h) || h === '[::1]' || h === '::1' || /^\[::ffff:7f[\da-f]{2}:[\da-f]{1,4}\]$/i.test(h);

/** A peer address we are willing to send a token to: https anywhere; plain http only inside the tailnet (or this machine, for tests). */
export function checkUrl(raw: string, via: Via): string {
  let u: URL;
  try {
    u = new URL(/^https?:\/\//.test(raw.trim()) ? raw.trim() : `${via === 'internet' ? 'https' : 'http'}://${raw.trim()}`);
  } catch {
    throw new Error(t('Adres anlaşılamadı'));
  }
  if (u.protocol === 'http:' && !isTailnetHost(u.hostname) && !isLoopback(u.hostname))
    throw new Error(t('İnternet üzerinden yalnızca https adresi kullanılabilir (parola ve belirteç düz metin gitmesin)'));
  if (!u.port && u.protocol === 'http:' && !isLoopback(u.hostname) && isTailnetHost(u.hostname)) u.port = String(PORT);
  return u.origin;
}

// ---------------- Tailscale ----------------

const run = promisify(execFile);
const TS_BINS = ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale', '/usr/bin/tailscale'];
let tsBin: string | undefined;

export interface TailscaleState {
  installed: boolean;
  running: boolean;
  ip: string | null;
  dnsName: string | null;
  peers: { name: string; ip: string; online: boolean; os: string }[];
}

async function tailscaleJson(): Promise<any | null> {
  const bins = tsBin ? [tsBin] : TS_BINS;
  for (const b of bins) {
    try {
      const { stdout } = await run(b, ['status', '--json'], { timeout: 5000 });
      tsBin = b;
      return JSON.parse(stdout);
    } catch (e: any) {
      if (e.code === 'ENOENT') continue;
      tsBin = b; // installed, but status failed (stopped / logged out)
      try {
        return JSON.parse(e.stdout ?? '');
      } catch {
        return {};
      }
    }
  }
  tsBin = undefined;
  return null;
}

/** Runs the tailscale CLI found by tailscaleJson (Mac app bundle, Homebrew, Linux package). */
export async function tailscaleRun(args: string[], timeout = 15_000): Promise<string> {
  if (!tsBin) await tailscaleJson();
  if (!tsBin) throw new Error('tailscale is not installed');
  const { stdout } = await run(tsBin, args, { timeout });
  return stdout;
}

export async function tailscale(): Promise<TailscaleState> {
  const j = await tailscaleJson();
  if (!j) return { installed: false, running: false, ip: null, dnsName: null, peers: [] };
  const running = j.BackendState === 'Running';
  const ip = running ? ((j.Self?.TailscaleIPs ?? []) as string[]).find((x) => x.includes('.')) ?? null : null;
  const list = Object.values((j.Peer ?? {}) as Record<string, any>).map((p) => ({
    name: p.HostName as string,
    ip: ((p.TailscaleIPs ?? []) as string[]).find((x) => x.includes('.')) ?? '',
    online: !!p.Online,
    os: p.OS ?? '',
  }));
  return { installed: true, running, ip, dnsName: running ? String(j.Self?.DNSName ?? '').replace(/\.$/, '') || null : null, peers: list.filter((p) => p.ip) };
}

/** Where other machines reach this one, by transport. */
export async function myUrls() {
  const ts = await tailscale();
  return { tailscale: ts.ip && listening === ts.ip ? `http://${ts.ip}:${PORT}` : null, internet: node().publicUrl };
}

// ---------------- talking to a peer ----------------

export async function call<T = any>(url: string, path: string, opts: { method?: string; token?: string | null; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 8000);
  try {
    const res = await fetch(url + path, {
      method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
      headers: { 'content-type': 'application/json', ...(opts.token ? { 'x-selfdrive-peer': opts.token } : {}) },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: ctl.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
    return data as T;
  } catch (e: any) {
    if (e.name === 'AbortError') throw new Error(t('Makine yanıt vermedi'));
    if (e.cause?.code === 'ECONNREFUSED') throw new Error(t('Bağlantı reddedildi (SelfDrive kapalı ya da makineler arası bağlantısı açık değil)'));
    throw e.cause?.code ? new Error(t('Ulaşılamadı ({code})', { code: e.cause.code })) : e;
  } finally {
    clearTimeout(timer);
  }
}

export interface Hello {
  selfdrive: true;
  proto: number;
  id: string;
  name: string;
  version: string;
  /** commit of the running code, and whether it is an installed bundle (can update itself) */
  build?: string | null;
  installed?: boolean;
  pairing: boolean;
}
export const hello = (): Hello => {
  const n = node();
  const b = build();
  return { selfdrive: true, proto: MESH_PROTO, id: n.id, name: n.name, version: VERSION, build: b.commit, installed: b.installed, pairing: !!activeCode() };
};

/** Online state of each peer, refreshed in the background (the switcher reads it). */
const status = new Map<string, { online: boolean; checked: number; error?: string; version?: string; name?: string; build?: string | null; installed?: boolean }>();
export const peerStatus = (id: string) => status.get(id) ?? { online: false, checked: 0 };
export async function checkPeers() {
  await Promise.all(
    peers().map(async (p) => {
      if (!p.url) return status.set(p.id, { online: false, checked: Date.now(), error: t('Bu makineden ulaşılabilir adresi yok') });
      try {
        const h = await call<Hello>(p.url, '/mesh/hello', { timeoutMs: 4000, token: p.token });
        if (h.id !== p.id) throw new Error(t('Bu adreste başka bir SelfDrive var'));
        status.set(p.id, { online: true, checked: Date.now(), version: h.version, name: h.name, build: h.build ?? null, installed: !!h.installed });
      } catch (e: any) {
        status.set(p.id, { online: false, checked: Date.now(), error: e.message });
      }
    }),
  );
}

/** SelfDrive nodes on the tailnet (each online peer probed on our port). */
export async function discover() {
  const ts = await tailscale();
  if (!ts.running) return { tailscale: ts, found: [] as (Hello & { url: string; host: string; paired: boolean })[] };
  const paired = new Set(peers().map((p) => p.id));
  const me = node().id;
  const found = (
    await Promise.all(
      // our own port and the default one (a machine on a custom port is still found by its peers on 1881)
      ts.peers
        .filter((p) => p.online)
        .flatMap((p) => [...new Set([PORT, 1881])].map((port) => ({ ...p, port })))
        .map(async (p) => {
          const url = `http://${p.ip}:${p.port}`;
          try {
            const h = await call<Hello>(url, '/mesh/hello', { timeoutMs: 2500 });
            return h.selfdrive && h.id !== me ? { ...h, url, host: p.name, paired: paired.has(h.id) } : null;
          } catch {
            return null;
          }
        }),
    )
  ).filter((x): x is NonNullable<typeof x> => !!x);
  return { tailscale: ts, found };
}

// ---------------- pairing ----------------

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
let code: { value: string; expires: number; tries: number; byIp: Map<string, number> } | null = null;
/** Wrong tries: 3 per address, 20 in all. Guessing stays hopeless (31^6 codes) and one stranger cannot burn the code. */
const PER_IP = 3;
const TOTAL = 20;
const activeCode = () => (code && code.expires > Date.now() && code.tries < TOTAL ? code : null);

export function newCode(ttlMs = 10 * 60_000) {
  const pick = () => Array.from(randomBytes(6), (b) => ALPHABET[b % ALPHABET.length]).join('');
  const v = pick();
  code = { value: `${v.slice(0, 3)}-${v.slice(3)}`, expires: Date.now() + ttlMs, tries: 0, byIp: new Map() };
  return { code: code.value, expires: code.expires };
}
export const cancelCode = () => void (code = null);
export const codeView = () => {
  const c = activeCode();
  return c ? { code: c.value, expires: c.expires, triesLeft: TOTAL - c.tries } : null;
};

const norm = (s: string) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Their side of pairing: a peer presents our code and its own token for us. */
function acceptPair(body: any, ip = '?', fromHere = false): { id: string; name: string; version: string; token: string } {
  const c = activeCode();
  if (!c) throw Object.assign(new Error(t('Bu makinede geçerli bir eşleme kodu yok (süresi dolmuş olabilir)')), { status: 403 });
  const mine = c.byIp.get(ip) ?? 0;
  if (mine >= PER_IP) throw Object.assign(new Error(t('Bu adresten çok fazla hatalı deneme; yeni bir kod oluşturun')), { status: 429 });
  const a = Buffer.from(norm(body?.code)),
    b = Buffer.from(norm(c.value));
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    c.tries++;
    c.byIp.set(ip, mine + 1);
    throw Object.assign(new Error(t('Kod hatalı ({n} deneme kaldı)', { n: Math.max(0, PER_IP - mine - 1) })), { status: 403 });
  }
  const from = body?.from ?? {};
  if (typeof from.id !== 'string' || typeof from.name !== 'string') throw Object.assign(new Error(t('Eksik bilgi')), { status: 400 });
  if (from.id === node().id) throw Object.assign(new Error(t('Bir makine kendisiyle eşlenemez')), { status: 400 });
  const via: Via = ['tailscale', 'internet', 'local'].includes(from.via) ? from.via : 'internet';
  let url: string | null = null;
  try {
    url = from.url ? checkUrl(String(from.url), via) : null;
  } catch {
    url = null;
  }
  // An unusable address may leave a peer one-way, but a machine elsewhere must not point us at our own ports.
  if (url && !fromHere && isLoopback(new URL(url).hostname)) throw Object.assign(new Error(t('Geçersiz geri dönüş adresi')), { status: 400 });
  const token = randomBytes(32).toString('base64url');
  const list = peers().filter((p) => p.id !== from.id);
  list.push({
    id: from.id,
    name: String(from.name).slice(0, 40),
    url,
    via,
    token: typeof from.token === 'string' && from.token.length >= 20 ? from.token : null,
    grant: sha(token),
    addedAt: Date.now(),
    version: typeof from.version === 'string' ? from.version : undefined,
  });
  savePeers(list);
  code = null; // one use, only after a valid peer was stored
  void checkPeers();
  const n = node();
  return { id: n.id, name: n.name, version: VERSION, token };
}

/** Our side: send the code shown on the other machine, with a token for it to call us back. */
export async function pairWith(rawUrl: string, codeText: string, via: Via) {
  const n = node();
  if (!n.enabled) throw new Error(t('Önce bu makinede "Makineler arası bağlantı"yı aç'));
  const url = checkUrl(rawUrl, via);
  const h = await call<Hello>(url, '/mesh/hello', { timeoutMs: 5000 });
  if (!h.selfdrive) throw new Error(t('Bu adreste SelfDrive yok'));
  if (h.proto !== MESH_PROTO) throw new Error(t('Sürümler uyumsuz (o makine {theirs}, bu makine {mine}); ikisini de güncelle', { theirs: h.version, mine: VERSION }));
  if (h.id === n.id) throw new Error(t('Bu adres bu makinenin kendisi'));
  const mine = await myUrls();
  const back = via === 'tailscale' ? mine.tailscale ?? mine.internet : via === 'local' ? `http://127.0.0.1:${PORT}` : mine.internet ?? mine.tailscale;
  const token = randomBytes(32).toString('base64url');
  const r = await call<{ id: string; name: string; version: string; token: string }>(url, '/mesh/pair', {
    body: { code: codeText, from: { id: n.id, name: n.name, url: back, via, token, version: VERSION } },
  });
  const list = peers().filter((p) => p.id !== r.id);
  const p: Peer = { id: r.id, name: r.name, url, via, token: r.token, grant: sha(token), addedAt: Date.now(), version: r.version };
  list.push(p);
  savePeers(list);
  await checkPeers(); // so the list shows it online right away
  return { peer: view(p), oneWay: !back };
}

export async function unpair(id: string, tell = true) {
  const p = peer(id);
  if (!p) return;
  savePeers(peers().filter((x) => x.id !== id));
  status.delete(id);
  if (tell && p.url && p.token) await call(p.url, '/mesh/unpair', { token: p.token, body: {}, timeoutMs: 3000 }).catch(() => {});
}

export const view = (p: Peer) => ({ id: p.id, name: p.name, url: p.url, via: p.via, addedAt: p.addedAt, version: peerStatus(p.id).version ?? p.version, canReach: !!(p.url && p.token), ...peerStatus(p.id) });

// ---------------- installing SelfDrive on a new machine from this one ----------------

/**
 * Release bundles (scripts/release.mjs) this machine can hand out: <repo>/release/<version>-<commit>/ on the
 * machine where SelfDrive is developed, <data>/releases/… on an installed machine (the installer keeps its bundle).
 */
export interface Manifest {
  name: 'selfdrive';
  version: string;
  commit: string;
  builtAt: number;
  node: { version: string; files: Record<string, { file: string; url: string; sha256: string }> };
  bundles: Record<string, { file: string; sha256: string; size: number }>;
}
const RELEASE_DIRS = () => [join(ROOT, 'release'), join(DATA_DIR, 'releases')];
export function latestRelease(): { dir: string; manifest: Manifest } | null {
  let best: { dir: string; manifest: Manifest } | null = null;
  for (const base of RELEASE_DIRS()) {
    if (!existsSync(base)) continue;
    for (const name of readdirSync(base)) {
      const f = join(base, name, 'manifest.json');
      if (!existsSync(f)) continue;
      try {
        const m = JSON.parse(readFileSync(f, 'utf8')) as Manifest;
        if (m.name === 'selfdrive' && (!best || m.builtAt > best.manifest.builtAt)) best = { dir: join(base, name), manifest: m };
      } catch {}
    }
  }
  return best;
}

/** Whether createInvite() could actually hand this machine's release bundle to a paired machine. */
export function canServeRelease(): boolean {
  const n = node();
  return !!n.enabled && !!(listening || n.publicUrl) && !!latestRelease();
}

/** One-time install invitations: a token for downloading, and a pairing code the new machine uses at the end. */
const invites = new Map<string, { expires: number; code: string; url: string }>();
const INVITE_MS = 30 * 60_000;
export function createInvite() {
  const n = node();
  if (!n.enabled) throw new Error(t('Önce "Makineler arası bağlantı"yı aç'));
  const rel = latestRelease();
  if (!rel) throw new Error(t('Bu makinede hazır sürüm paketi yok (pnpm release)'));
  const base = listening ? `http://${listening}:${PORT}` : n.publicUrl;
  if (!base) throw new Error(t('Bu makineye başka makineden ulaşılamıyor: Tailscale\'i aç ya da bir internet adresi gir'));
  for (const [k, v] of invites) if (v.expires < Date.now()) invites.delete(k);
  const token = randomBytes(18).toString('base64url');
  const { code: c } = newCode(INVITE_MS);
  invites.set(token, { expires: Date.now() + INVITE_MS, code: c, url: base });
  return {
    /** release base URL (for a paired machine updating itself, server/selfUpdate.ts) */
    from: `${base}/mesh/release/${token}`,
    command: `curl -fsSL ${base}/mesh/install/${token} | sh`,
    expires: Date.now() + INVITE_MS,
    version: rel.manifest.version,
    targets: Object.keys(rel.manifest.bundles),
  };
}
const invite = (token: string) => {
  const v = invites.get(token);
  return v && v.expires > Date.now() ? v : null;
};

// ---------------- the public side: /mesh/* ----------------

/** Routes other machines call. `api` is the app's own API router, reused as-is for an authenticated peer. */
export function meshRouter(api: express.Router) {
  const r = express.Router();
  r.get('/hello', (req, res) => {
    if (!node().enabled) return res.status(404).json({ error: t('makineler arası bağlantı kapalı') });
    // the exact build is for paired machines only (it tells which fixes a machine lacks)
    const h = hello();
    res.json(peerOf(req) ? h : { ...h, build: null, installed: false });
  });
  r.post('/pair', express.json(), (req, res) => {
    if (!node().enabled) return res.status(404).json({ error: t('makineler arası bağlantı kapalı') });
    try {
      const addr = req.socket.remoteAddress ?? '?';
      const h = req.headers;
      // A proxy header is evidence of a relay even when its value is empty; check presence, not truthiness.
      const fromHere =
        ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(addr) &&
        !(['x-forwarded-for', 'cf-connecting-ip', 'x-real-ip', 'forwarded'] as const).some((name) => Object.hasOwn(h, name));
      res.json(acceptPair(req.body, addr, fromHere));
    } catch (e: any) {
      res.status(e.status ?? 400).json({ error: e.message });
    }
  });
  const gate = (req: Request, res: Response, next: NextFunction) => {
    const p = peerOf(req);
    if (!p) return res.status(401).json({ error: 'peer unauthorized' });
    (req as any).meshPeer = p;
    next();
  };
  r.post('/unpair', gate, (req, res) => {
    void unpair((req as any).meshPeer.id, false);
    res.json({ ok: true });
  });
  r.use('/api', gate, api);

  // New machine: the installer script, then the manifest and bundle it names (token-gated, 30 minutes).
  r.get('/install/:token', (req, res) => {
    const inv = node().enabled ? invite(req.params.token) : null;
    const rel = latestRelease();
    if (!inv || !rel) return res.status(404).type('text/plain').send(`echo "SelfDrive: ${t('bu kurulum bağlantısı geçersiz ya da süresi dolmuş.').replace(/["$`\\]/g, '')}" >&2; exit 1\n`);
    const script = readFileSync(join(rel.dir, 'install.sh'), 'utf8')
      .replace('__SELFDRIVE_FROM__', `${inv.url}/mesh/release/${req.params.token}`)
      .replace('__SELFDRIVE_PAIR_URL__', inv.url)
      .replace('__SELFDRIVE_PAIR_CODE__', inv.code);
    res.type('text/plain').send(script);
  });
  r.get('/release/:token/:file', (req, res) => {
    const rel = node().enabled && invite(req.params.token) ? latestRelease() : null;
    if (!rel) return res.status(404).json({ error: t('geçersiz ya da süresi dolmuş bağlantı') });
    const f = req.params.file;
    const ok = f === 'manifest.json' || f === 'manifest.env' || Object.values(rel.manifest.bundles).some((b) => b.file === f);
    if (!ok) return res.status(404).json({ error: t('yok') });
    res.sendFile(join(rel.dir, f));
  });
  return r;
}

// ---------------- the local side: /m/<peer>/... forwarded with the peer token ----------------

const HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'host', 'cookie', 'origin', 'referer', 'x-selfdrive-peer', 'content-length']);

/** Forward /m/:peer/api/<rest> (already authenticated as the local user) to the peer's /mesh/api/<rest>. */
export function forward(req: IncomingMessage, res: ServerResponse, peerId: string, rest: string) {
  const p = peer(peerId);
  const fail = (code: number, error: string) => {
    if (res.headersSent) return res.end();
    res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify({ error }));
  };
  if (!p) return fail(404, t('Bu makine artık eşli değil'));
  if (!p.url || !p.token) return fail(502, t('Bu makineye buradan ulaşılamıyor (adresi yok)'));
  const target = new URL(p.url + '/mesh/api' + rest);
  const headers: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined && !HOP.has(k)) headers[k] = v;
  headers['x-selfdrive-peer'] = p.token;
  if (req.headers['content-length']) headers['content-length'] = req.headers['content-length'];
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
  const up = send(target, { method: req.method, headers, timeout: 60_000 }, (r) => {
    // Their 401 means our pairing is gone; never let it look like the local session expired.
    if (r.statusCode === 401) {
      r.resume();
      return fail(409, t('Bu makineyle eşleşme artık geçerli değil; Makineler penceresinden yeniden eşle'));
    }
    const h: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(r.headers)) if (v !== undefined && !['set-cookie', 'connection', 'transfer-encoding'].includes(k)) h[k] = v;
    // served from this machine's own origin: never as a page that could run the other machine's script here
    h['x-content-type-options'] = 'nosniff';
    h['content-security-policy'] = "sandbox; default-src 'none'";
    res.writeHead(r.statusCode ?? 502, h);
    r.pipe(res);
  });
  up.on('timeout', () => up.destroy(new Error('timeout')));
  up.on('error', (e: any) => fail(502, t('{name} makinesine ulaşılamıyor ({error})', { name: p.name, error: e.code ?? e.message })));
  req.pipe(up);
}

/**
 * /m/:peer/ws → the peer's /mesh/ws, messages piped both ways. The browser's socket is accepted only once the
 * peer has answered, so an unreachable machine reads as "no connection" instead of open-then-closed.
 */
export function relaySocket(peerId: string, req: IncomingMessage, socket: Duplex, head: Buffer, accept: (cb: (ws: WebSocket) => void) => void) {
  const p = peer(peerId);
  const refuse = (code: number, text: string) => {
    socket.write(`HTTP/1.1 ${code} ${text}\r\n\r\n`);
    socket.destroy();
  };
  if (!p?.url || !p.token) return refuse(404, 'Not Found');
  const remote = new WebSocket(p.url.replace(/^http/, 'ws') + '/mesh/ws', { headers: { 'x-selfdrive-peer': p.token }, handshakeTimeout: 8000 });
  remote.once('error', () => refuse(502, 'Bad Gateway'));
  remote.once('unexpected-response', (_r, res) => {
    res.resume();
    refuse(502, 'Bad Gateway');
  });
  remote.once('open', () => {
    remote.removeAllListeners('error');
    // A peer frame can be invalid before the browser handshake finishes. ws emits 'error' even with no
    // listener, which would take down the daemon during that window; keep a guard until 'local' exists.
    remote.on('error', () => {
      socket.destroy();
      remote.terminate();
    });
    accept((local) => {
      remote.removeAllListeners('error');
      remote.on('message', (d) => local.readyState === local.OPEN && local.send(String(d)));
      local.on('message', (d) => remote.readyState === remote.OPEN && remote.send(String(d)));
      const closeBoth = () => {
        if (local.readyState <= local.OPEN) local.close();
        if (remote.readyState <= remote.OPEN) remote.terminate();
      };
      remote.on('close', closeBoth);
      remote.on('error', closeBoth);
      local.on('close', closeBoth);
    });
  });
  socket.once('close', () => remote.readyState === remote.CONNECTING && remote.terminate());
}

// ---------------- the tailnet listener ----------------

let listener: Server | null = null;
let listening: string | null = null;
let app: RequestListener | null = null;
let upgrade: ((req: IncomingMessage, socket: Duplex, head: Buffer) => void) | null = null;

/** Keep a /mesh-only listener on the tailnet IP while the mesh is on and Tailscale runs. */
export async function syncListener() {
  if (!app) return;
  const want = node().enabled ? (await tailscale()).ip : null;
  if (want === listening) return;
  if (listener) {
    listener.close();
    listener = null;
    listening = null;
  }
  if (!want) return;
  const handler = app;
  const srv = createServer((req, res) => {
    if (!(req.url ?? '').startsWith('/mesh/')) return res.writeHead(404).end();
    handler(req, res);
  });
  srv.on('upgrade', (req, socket, head) => ((req.url ?? '').startsWith('/mesh/') && upgrade ? upgrade(req, socket, head) : socket.destroy()));
  await new Promise<void>((ok) => {
    srv.once('error', (e) => {
      console.error(`[mesh] tailnet listener ${want}:${PORT}:`, (e as Error).message);
      ok();
    });
    srv.listen(PORT, want, () => {
      listener = srv;
      listening = want;
      console.log(`  Machines: listening on the tailnet at http://${want}:${PORT}`);
      ok();
    });
  });
}

export function startMesh(handler: RequestListener, onUpgrade: (req: IncomingMessage, socket: Duplex, head: Buffer) => void) {
  app = handler;
  upgrade = onUpgrade;
  node();
  const tick = () => void syncListener().then(checkPeers).catch((e) => console.error('[mesh]', e.message));
  tick();
  setInterval(tick, 30_000).unref();
}

export const meshVersion = VERSION;
