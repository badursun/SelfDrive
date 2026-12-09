import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { bus } from './bus.ts';
import { ROOT } from './config.ts';
import * as db from './db.ts';
import { t } from './i18n.ts';
import * as mesh from './mesh.ts';
import { safeRestart } from './safeRestart.ts';
import { build, selfUpdate, updateJob } from './selfUpdate.ts';
import { resolveBin } from './adapters/registry.ts';

const run = promisify(execFile);

/**
 * "A new SelfDrive is out": this machine looks at the latest public release on GitHub (at boot and every 6 hours),
 * shows a banner when it is newer than what runs here, and updates on the user's word, never by itself:
 *  - an installed SelfDrive (install.sh) downloads and switches the bundle;
 *  - a source checkout fast-forwards its branch, installs dependencies if the lockfile moved and rebuilds the UI.
 * Either way the projects are paused at a safe point first and resume after the restart (safeRestart).
 * Paired machines are updated from here the same careful way (peerSafeUpdate).
 */
export const RELEASE_BASE = 'https://github.com/badursun/SelfDrive/releases/latest/download';
const RELEASE_API = 'https://api.github.com/repos/badursun/SelfDrive/releases/latest';
const EVERY_MS = 6 * 3600_000;

export interface LatestRelease {
  version: string;
  commit: string | null;
  notes: string;
  url: string;
}
interface CheckState {
  latest: LatestRelease | null;
  checkedAt: number | null;
  error: string | null;
}
let check: CheckState = { latest: null, checkedAt: null, error: null };
/** Tests: pretend the release check found this. */
export const setLatestForTest = (latest: LatestRelease | null) => (check = { latest, checkedAt: Date.now(), error: null });

/** -1, 0, 1 for dotted numeric versions ("0.2.10" > "0.2.9"); anything after a "-" is ignored. */
export function compareVersions(a: string, b: string): number {
  const p = (v: string) => v.split('-')[0].split('.').map((x) => parseInt(x, 10) || 0);
  const x = p(a),
    y = p(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

const UA = { 'user-agent': 'SelfDrive-update-check', accept: 'application/json' };

export async function checkLatest(): Promise<CheckState> {
  try {
    const res = await fetch(`${RELEASE_BASE}/manifest.json`, { headers: UA, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const m = (await res.json()) as { name?: string; version?: string; commit?: string };
    if (m.name !== 'selfdrive' || typeof m.version !== 'string' || !/^\d+\.\d+\.\d+/.test(m.version)) throw new Error(t('sürüm bilgisi geçersiz'));
    let notes = check.latest?.version === m.version ? check.latest.notes : '';
    let url = `https://github.com/badursun/SelfDrive/releases/tag/v${m.version}`;
    if (!notes) {
      try {
        const r = await fetch(RELEASE_API, { headers: { ...UA, accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20_000) });
        const j = (await r.json()) as { tag_name?: string; body?: string; html_url?: string };
        if (r.ok && j.tag_name === `v${m.version}`) {
          notes = String(j.body ?? '').slice(0, 20_000);
          if (j.html_url) url = j.html_url;
        }
      } catch {}
    }
    check = { latest: { version: m.version, commit: m.commit ?? null, notes, url }, checkedAt: Date.now(), error: null };
  } catch (e: any) {
    check = { ...check, checkedAt: Date.now(), error: String(e?.message ?? e).slice(0, 200) };
  }
  broadcast();
  return check;
}

interface Notice {
  /** A version the user chose to skip: no banner for it (a newer one shows again). */
  skip?: string;
  /** "Remind me later": no banner until then. */
  snoozeUntil?: number;
}
const notice = () => db.kv.get<Notice>('releaseNotice') ?? {};
const peerNoticeKey = (peers: PeerOutdated[]) => `peers:${peers.map((p) => `${p.id}@${p.version}`).sort().join(',')}`;
/** The version peerSafeUpdate can actually serve: this machine's bundle only when it beats the published one. */
const peerSourceVersion = (latest: LatestRelease | null) => {
  const local = mesh.canServeRelease() ? mesh.latestRelease() : null;
  return local && (!latest || compareVersions(local.manifest.version, latest.version) > 0) ? local.manifest.version : latest?.version ?? null;
};

export interface PeerOutdated {
  id: string;
  name: string;
  version: string | null;
  canUpdate: boolean;
}

export interface ReleaseView {
  enabled: boolean;
  current: { version: string; commit: string | null; installed: boolean };
  latest: LatestRelease | null;
  checkedAt: number | null;
  error: string | null;
  /** This machine runs an older version than the latest release. */
  newer: boolean;
  /** Paired machines behind the latest release (or behind this machine). */
  peers: PeerOutdated[];
  /** The banner is up: something is newer and the user has not skipped or snoozed it. */
  banner: boolean;
  skip: string | null;
  snoozeUntil: number | null;
  /** An update of this machine running right now. */
  applying: { step: string; error?: string } | null;
  peerJobs: Record<string, PeerJob>;
}

export function releaseView(): ReleaseView {
  const b = build();
  const enabled = db.globalSettings.get().updateCheck !== false;
  const latest = check.latest;
  const newer = !!latest && compareVersions(latest.version, b.version) > 0;
  const target = peerSourceVersion(latest);
  const peers: PeerOutdated[] = mesh
    .peers()
    .map(mesh.view)
    .filter((p) => !!target && p.online && !!p.version && compareVersions(target, p.version) > 0)
    .map((p) => ({ id: p.id, name: p.name, version: p.version ?? null, canUpdate: !!(p.canReach && p.installed) }));
  const n = notice();
  const what = newer ? latest!.version : peers.length ? peerNoticeKey(peers) : null;
  const banner = enabled && !!what && n.skip !== what && !(n.snoozeUntil && n.snoozeUntil > Date.now());
  return {
    enabled,
    current: { version: b.version, commit: b.commit, installed: b.installed },
    latest,
    checkedAt: check.checkedAt,
    error: check.error,
    newer,
    peers,
    banner,
    skip: n.skip ?? null,
    snoozeUntil: n.snoozeUntil ?? null,
    applying,
    peerJobs: Object.fromEntries(peerJobs),
  };
}

/** What the banner is about now, as one key: skipping it hides exactly this, not the next release. */
export function noticeKey(v = releaseView()): string | null {
  if (v.newer && v.latest) return v.latest.version;
  return v.peers.length ? peerNoticeKey(v.peers) : null;
}

export function dismiss(how: 'later' | 'skip') {
  const v = releaseView();
  const key = noticeKey(v);
  db.kv.set('releaseNotice', how === 'skip' ? { skip: key ?? undefined } : { ...notice(), snoozeUntil: Date.now() + 24 * 3600_000 });
  broadcast();
  return releaseView();
}

export const broadcast = () => bus.send({ type: 'release', view: releaseView() as any });

let timer: NodeJS.Timeout | null = null;
export function startReleaseCheck() {
  if (timer) return;
  const loop = async () => {
    if (db.globalSettings.get().updateCheck !== false) await checkLatest().catch(() => {});
    timer = setTimeout(() => void loop(), EVERY_MS);
  };
  timer = setTimeout(() => void loop(), 15_000);
}

// ---------------- updating this machine ----------------

let applying: { step: string; error?: string } | null = null;
function step(s: string | null, error?: string) {
  applying = s === null ? null : { step: s, error };
  broadcast();
}

async function git(args: string[], timeout = 60_000) {
  const { stdout } = await run('git', ['-C', ROOT, ...args], { timeout, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } });
  return stdout.trim();
}

/** A source checkout: fast-forward only, then dependencies and the UI build. Nothing is restarted if a step fails. */
async function updateCheckout() {
  step(t('Kaynak kod alınıyor (git fetch)'));
  await git(['fetch', '--quiet'], 120_000);
  let upstream: string;
  try {
    upstream = await git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  } catch {
    throw new Error(t('Bu dalın takip ettiği uzak dal yok; güncellemeyi elle yap'));
  }
  const lockBefore = await git(['rev-parse', 'HEAD:pnpm-lock.yaml']).catch(() => '');
  const behind = Number(await git(['rev-list', '--count', `HEAD..${upstream}`])) || 0;
  if (behind) {
    step(t('{n} yeni commit birleştiriliyor', { n: behind }));
    try {
      await git(['merge', '--ff-only', '--quiet', upstream]);
    } catch (e: any) {
      throw new Error(t('Hızlı ileri alınamadı (bu makinede gönderilmemiş commit ya da çakışan değişiklik var); git pull\'u elle yap. {detail}', { detail: String(e?.stderr ?? e?.message ?? '').trim().slice(0, 200) }));
    }
  }
  const lockAfter = await git(['rev-parse', 'HEAD:pnpm-lock.yaml']).catch(() => '');
  const pnpm = resolveBin('pnpm');
  if (!pnpm) throw new Error(t('pnpm bulunamadı; bağımlılıkları ve arayüzü elle derle (pnpm install && pnpm build)'));
  if (lockBefore !== lockAfter || !existsSync(join(ROOT, 'node_modules'))) {
    step(t('Bağımlılıklar kuruluyor'));
    await run(pnpm, ['install', '--frozen-lockfile'], { cwd: ROOT, timeout: 10 * 60_000, env: process.env });
  }
  step(t('Arayüz derleniyor'));
  await run(pnpm, ['build'], { cwd: ROOT, timeout: 10 * 60_000, env: process.env, maxBuffer: 16 * 1024 * 1024 });
}

/** An installed SelfDrive: the bundle switch of selfUpdate, run once the projects are paused. */
async function updateInstalled(): Promise<void> {
  step(t('Yeni sürüm indiriliyor'));
  await selfUpdate(RELEASE_BASE, () => [], () => process.kill(process.pid, 'SIGTERM'));
  // selfUpdate works in the background and exits the daemon at the end; wait for it or for its error
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000));
    const j = updateJob();
    if (!j) continue;
    if (j.state === 'error') throw new Error((j as any).error ?? j.step);
    if (j.state === 'restarting' || j.state === 'done') return;
    step(j.step);
  }
}

export async function applySelfUpdate() {
  if (applying && !applying.error) throw new Error(t('Güncelleme zaten sürüyor'));
  const b = build();
  try {
    // A released version can be rebuilt without new code. Nothing would switch or restart in updateInstalled();
    // pausing projects and writing a restart plan here would leave both stuck until the next daemon boot.
    if (b.installed && check.latest?.commit && check.latest.commit === b.commit) {
      step(null);
      return;
    }
    if (!b.installed) {
      // pull and build while agents keep working: a running daemon does not reload code, the restart does
      await updateCheckout();
      step(t('Projeler güvenli noktada duraklatılıp yeniden başlatılıyor'));
      await safeRestart();
    } else {
      step(t('Projeler güvenli noktada duraklatılıyor'));
      await safeRestart({ restart: updateInstalled });
    }
  } catch (e: any) {
    step(t('Güncellenemedi'), String(e?.message ?? e).slice(0, 400));
    throw e;
  }
}

// ---------------- updating a paired machine ----------------

export interface PeerJob {
  state: 'running' | 'done' | 'error';
  step: string;
  error?: string;
  at: number;
}
const peerJobs = new Map<string, PeerJob>();
function peerStep(id: string, next: Partial<PeerJob>) {
  peerJobs.set(id, { ...(peerJobs.get(id) ?? { state: 'running', step: '', at: Date.now() }), ...next });
  broadcast();
}

/** One polling step (1 s); tests shorten it. */
const TICK = () => Number(process.env.SELFDRIVE_UPDATE_TICK_MS) || 1000;
const sleep = (ticks: number) => new Promise((r) => setTimeout(r, ticks * TICK()));

/**
 * Update a paired, installed machine without cutting its agents: pause its running projects, wait until each has
 * settled, ask it to update itself (from this machine's own release bundle when that is at least as new as GitHub's,
 * else from GitHub), wait for it to come back on the new build, and resume the projects it paused.
 * Works with machines on older versions too: it only uses their project, hold and self-update endpoints.
 */
export function peerSafeUpdate(peerId: string) {
  const p = mesh.peer(peerId);
  if (!p?.url || !p.token) throw new Error(t('Bu makineye ulaşılamıyor'));
  if (peerJobs.get(peerId)?.state === 'running') throw new Error(t('Güncelleme zaten sürüyor'));
  const url = p.url,
    token = p.token;
  const call = <T = any>(path: string, opts: { body?: unknown; method?: string; timeoutMs?: number } = {}) => mesh.call<T>(url, `/mesh/api${path}`, { token, ...opts });
  peerStep(peerId, { state: 'running', step: t('hazırlanıyor'), error: undefined, at: Date.now() });

  void (async () => {
    const held: string[] = [];
    try {
      // the source: the public release, which every machine can reach; this machine's own release folder only
      // for a build newer than what is published (the peer must be able to connect back here for that: a
      // Tailscale ACL that lets this machine in but not the peer out makes the download fail)
      const local = mesh.latestRelease();
      const gh = check.latest ?? (await checkLatest()).latest;
      let from = RELEASE_BASE;
      let target = gh?.commit ?? null;
      if (local && (!gh || compareVersions(local.manifest.version, gh.version) > 0)) {
        try {
          from = mesh.createInvite().from;
          target = local.manifest.commit;
        } catch {
          // this machine cannot serve its bundle (no listener, mesh off): the public release it is
        }
      }
      if (!target) throw new Error(t('Yayımlanmış sürüm bilgisi alınamadı'));

      const projects = await call<{ id: string; name: string; running: boolean; hold: { state: string } | null }[]>('/projects');
      for (const pr of projects.filter((x) => x.running && !x.hold)) {
        peerStep(peerId, { step: t('{project} duraklatılıyor', { project: pr.name }) });
        await call(`/projects/${encodeURIComponent(pr.id)}/hold`, { body: {} });
        held.push(pr.id);
      }
      // wait for each paused project to reach its safe point (15 min, then cut the turns, as a safe restart does)
      const deadline = Date.now() + 900 * TICK();
      for (;;) {
        const list = await call<{ id: string; name: string; hold: { state: string } | null }[]>('/projects');
        const waiting = list.filter((x) => held.includes(x.id) && x.hold?.state === 'pausing');
        if (!waiting.length) break;
        if (Date.now() > deadline) {
          for (const w of waiting) await call(`/projects/${encodeURIComponent(w.id)}/hold`, { body: { force: true } }).catch(() => {});
          break;
        }
        peerStep(peerId, { step: t('Ajanlar işini güvenli noktaya getiriyor: {projects}', { projects: waiting.map((w) => w.name).join(', ') }) });
        await sleep(5);
      }

      peerStep(peerId, { step: t('güncelleme başlatılıyor') });
      // its own check still refuses while an agent is busy; a paused project settles within seconds
      for (let i = 0; ; i++) {
        try {
          await call('/system/self-update', { body: { from }, timeoutMs: 20_000 });
          break;
        } catch (e: any) {
          if (i >= 24) throw e;
          peerStep(peerId, { step: String(e.message).slice(0, 160) });
          await sleep(5);
        }
      }
      // follow it until it is back with the new build
      let back = false;
      for (let i = 0; i < 180; i++) {
        await sleep(2);
        const st = await call<{ job: { state: string; step: string; error?: string } | null; build: { commit: string | null } }>('/system/self-update', {
          timeoutMs: 8000,
        }).catch(() => null);
        if (st?.job?.state === 'error') {
          const why = st.job.error ?? st.job.step;
          throw new Error(from === RELEASE_BASE ? why : `${why} (${t('o makine bu makineden indiremedi; sürüm yayımlanınca GitHub\'dan alır')})`);
        }
        if (st?.build.commit === target) {
          back = true;
          break;
        }
        peerStep(peerId, { step: st?.job ? st.job.step : t('yeniden başlıyor…') });
      }
      if (!back) throw new Error(t('makine geri gelmedi; {cmd} ile bak', { cmd: 'selfdrive status' }));
      for (const id of held) {
        peerStep(peerId, { step: t('projeler devam ettiriliyor') });
        await call(`/projects/${encodeURIComponent(id)}/unhold`, { body: {} });
      }
      await mesh.checkPeers().catch(() => {});
      peerStep(peerId, { state: 'done', step: t('güncellendi') });
    } catch (e: any) {
      // never leave its projects paused because of us
      for (const id of held) await call(`/projects/${encodeURIComponent(id)}/unhold`, { body: {} }).catch(() => {});
      peerStep(peerId, { state: 'error', step: t('güncellenemedi'), error: String(e?.message ?? e).slice(0, 300) });
    }
  })();
  return peerJobs.get(peerId)!;
}
