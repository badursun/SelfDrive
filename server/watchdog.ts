import { bus } from './bus.ts';
import * as db from './db.ts';
import { allRuntimes, runtime } from './orchestrator.ts';
import { metrics } from './sysmetrics.ts';
import { usageView } from './usage.ts';
import { ROLE_LABEL_TR, ROLES, type Role } from './types.ts';

/**
 * Bekçi (watchdog): a background check every 20 s that keeps unattended work from silently hanging.
 *  - A tool call running too long: the agent is told first (warn), then the user is alerted (alert), and in full-auto
 *    the turn is cut (kill). Thresholds in Genel ayarlar (global settings.watchdog).
 *  - Critical memory pressure: projects with live agents are paused ("memory"), and resumed once pressure has been
 *    normal for 3 minutes (only the pauses the watchdog made).
 *  - Usage limits and login expiry are reported (the pause itself is done by ProjectRuntime.onLimit).
 * Its state drives the little guard at the bottom of the right bar.
 */
export interface WatchCheck {
  id: string;
  label: string;
  level: 'ok' | 'watch' | 'alert';
  detail: string;
}
export interface WatchAction {
  ts: number;
  text: string;
  project?: string;
}
export interface WatchdogState {
  mood: 'sleep' | 'ok' | 'watch' | 'alert' | 'act';
  checks: WatchCheck[];
  actions: WatchAction[];
  lastRun: number;
}

let state: WatchdogState = { mood: 'ok', checks: [], actions: [], lastRun: 0 };
export const watchdogState = () => state;

/** What was already done for one running tool call, so each step happens once. */
const handled = new Map<string, 'warn' | 'alert' | 'kill'>();
/** Projects the watchdog paused for memory, to resume only those. */
const memoryHeld = new Set<string>();
let pressureSince: number | null = null;
let calmSince: number | null = null;
let lastAct = 0;

function act(text: string, project?: string) {
  state.actions = [{ ts: Date.now(), text, project }, ...state.actions].slice(0, 60);
  lastAct = Date.now();
}

const mins = (ms: number) => Math.round(ms / 60_000);

async function tick() {
  const cfg = db.globalSettings.get().watchdog;
  const checks: WatchCheck[] = [];
  if (!cfg.enabled) {
    state = { ...state, mood: 'sleep', checks: [{ id: 'off', label: 'Bekçi kapalı', level: 'ok', detail: 'Genel ayarlar > Bekçi' }], lastRun: Date.now() };
    bus.send({ type: 'watchdog', state });
    return;
  }
  const live = allRuntimes().filter((rt) => rt.isActive());

  // ---- long tool calls ----
  const long: string[] = [];
  let toolLevel: WatchCheck['level'] = 'ok';
  const seen = new Set<string>();
  for (const rt of live) {
    for (const role of ROLES as readonly Role[]) {
      const a = rt.agents[role];
      const t = a?.tool;
      if (!a || a.state !== 'working' || !t) continue;
      const key = `${rt.project.id}:${role}:${t.since}`;
      seen.add(key);
      const age = Date.now() - t.since;
      const who = `${rt.project.name} · ${ROLE_LABEL_TR[role]}`;
      if (age < cfg.toolWarnMin * 60_000) continue;
      long.push(`${who}: ${t.name} ${mins(age)} dk`);
      const done = handled.get(key);
      if (!done) {
        handled.set(key, 'warn');
        toolLevel = 'watch';
        rt.post({
          sender: 'system',
          recipient: role,
          kind: 'system',
          wake: false,
          steer: true,
          text: `[SelfDrive watchdog] Your ${t.name} call (${t.detail.slice(0, 120)}) has been running for ${mins(age)} min. If it hangs or waits for input, stop it and continue another way. If it is legitimately long, say so in one line and keep going.`,
        });
        rt.event('watchdog', `${role}: ${t.name} running ${mins(age)} min; agent asked whether it hangs`);
        act(`${who}: ${t.name} ${mins(age)} dakikadır sürüyor; ajana takılıp takılmadığı soruldu`, rt.project.name);
      } else if (done === 'warn' && age >= cfg.toolAlertMin * 60_000) {
        handled.set(key, 'alert');
        rt.requestUser(
          role,
          `${ROLE_LABEL_TR[role]} ajanının ${t.name} çağrısı ${mins(age)} dakikadır sürüyor:\n\n\`${t.detail.slice(0, 300)}\`\n\nAjana ${cfg.toolWarnMin}. dakikada soruldu; hâlâ bitmedi.`,
          'Turu keseyim mi, beklesin mi?',
          ['Turu kes ve başka yoldan devam etsin', 'Beklesin, normal bir iş'],
          true,
        );
        act(`${who}: ${t.name} ${mins(age)} dk — sana soruldu`, rt.project.name);
      } else if (done === 'alert' && cfg.autoKillMin > 0 && age >= cfg.autoKillMin * 60_000 && rt.settings.fullAuto) {
        handled.set(key, 'kill');
        await a.interrupt().catch(() => {});
        rt.post({
          sender: 'system',
          recipient: role,
          kind: 'system',
          text: `[SelfDrive watchdog] Your ${t.name} call ran ${mins(age)} min and was interrupted (full-auto). Do not run it the same way again: find out why it hangs (timeouts, waiting for input, a server that never exits) and continue.`,
        });
        rt.event('watchdog', `${role}: ${t.name} interrupted after ${mins(age)} min (full-auto)`);
        act(`${who}: ${t.name} ${mins(age)} dk sonra kesildi (tam otomatik)`, rt.project.name);
      }
      toolLevel = handled.get(key) === 'warn' ? (toolLevel === 'alert' ? 'alert' : 'watch') : 'alert';
    }
  }
  for (const k of handled.keys()) if (!seen.has(k)) handled.delete(k);
  checks.push({
    id: 'tools',
    label: 'Uzun süren işler',
    level: long.length ? toolLevel : 'ok',
    detail: long.length ? long.join(' · ') : `${cfg.toolWarnMin} dakikayı geçen araç çağrısı yok`,
  });

  // ---- memory pressure ----
  const sample = metrics().samples.at(-1);
  const pressure = sample?.pressure ?? 0;
  const memLine = sample ? `${(sample.memUsedMb / 1024).toFixed(1)} / ${(sample.memTotalMb / 1024).toFixed(0)} GB` : '';
  if (pressure >= 4) {
    calmSince = null;
    pressureSince ??= Date.now();
    if (cfg.memoryPause && Date.now() - pressureSince > 15_000) {
      for (const rt of live) {
        if (rt.project.hold) continue;
        memoryHeld.add(rt.project.id);
        await rt.hold(false, { reason: 'memory', note: `Bellek baskısı kritik (${memLine}); normale dönünce kendiliğinden devam edecek` });
        act(`${rt.project.name}: bellek baskısı kritik, duraklatıldı`, rt.project.name);
      }
    }
  } else {
    pressureSince = null;
    if (pressure > 0 && pressure <= 1) calmSince ??= Date.now();
    if (memoryHeld.size && calmSince && Date.now() - calmSince > 3 * 60_000) {
      for (const id of [...memoryHeld]) {
        memoryHeld.delete(id);
        const rt = runtime(id);
        if (rt.project.hold?.reason === 'memory') {
          await rt.unhold('auto');
          act(`${rt.project.name}: bellek normale döndü, devam ediyor`, rt.project.name);
        }
      }
    }
  }
  checks.push({
    id: 'memory',
    label: 'Bellek',
    // macOS sits at "warn" for long stretches under normal load: only critical counts as a problem.
    level: pressure >= 4 ? 'alert' : 'ok',
    detail:
      (pressure >= 4 ? 'KRİTİK' : pressure === 2 ? 'uyarı seviyesinde' : 'normal') +
      (memLine ? ` · ${memLine}` : '') +
      (memoryHeld.size ? ` · ${memoryHeld.size} proje bellek yüzünden duraklatıldı` : ''),
  });

  // ---- usage limits / login ----
  const usage = usageView();
  const limited = usage.filter((u) => u.limitedUntil && u.limitedUntil > Date.now());
  const high = usage.flatMap((u) => u.windows.filter((w) => w.usedPercent >= 85).map((w) => `${u.name} ${w.label.toLowerCase()} %${Math.round(w.usedPercent)}`));
  const expiring = usage.filter((u) => u.loginExpiresAt && u.loginExpiresAt - Date.now() < 3 * 86400_000);
  checks.push({
    id: 'limits',
    label: 'Kullanım limitleri',
    level: limited.length || expiring.some((u) => u.loginExpiresAt! - Date.now() < 86400_000) ? 'alert' : high.length || expiring.length ? 'watch' : 'ok',
    detail: [
      ...limited.map((u) => `${u.name} limiti doldu, ${new Date(u.limitedUntil!).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}'de devam`),
      ...high,
      ...expiring.map((u) => `${u.name} oturumu ${new Date(u.loginExpiresAt!).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })} bitiyor`),
    ].join(' · ') || 'limitler rahat',
  });

  // ---- waiting on the user ----
  const asks = db.projects.list().flatMap((p) => db.attention.open(p.id).map(() => p.name));
  checks.push({
    id: 'asks',
    label: 'Seni bekleyenler',
    level: asks.length ? 'watch' : 'ok',
    detail: asks.length ? `${asks.length} uyarı: ${[...new Set(asks)].join(', ')}` : 'bekleyen karar yok',
  });

  const worst = checks.some((c) => c.level === 'alert') ? 'alert' : checks.some((c) => c.level === 'watch') ? 'watch' : 'ok';
  state = { mood: Date.now() - lastAct < 60_000 ? 'act' : worst, checks, actions: state.actions, lastRun: Date.now() };
  bus.send({ type: 'watchdog', state });
}

let timer: NodeJS.Timeout | null = null;
export function startWatchdog() {
  if (timer) return;
  const loop = () =>
    void tick()
      .catch((e) => console.error('[watchdog]', e))
      .finally(() => (timer = setTimeout(loop, 20_000)));
  timer = setTimeout(loop, 8_000);
}
