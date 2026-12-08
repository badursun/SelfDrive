import { bus } from './bus.ts';
import * as db from './db.ts';
import { allRuntimes, roleLabel, runtime } from './orchestrator.ts';
import { locale, t } from './i18n.ts';
import { metrics } from './sysmetrics.ts';
import { autoPushProject, type PushResult } from './autoPush.ts';
import { onGuardHit } from './guard.ts';
import { usageView } from './usage.ts';
import { ROLES, type Role } from './types.ts';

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
let lastPushRun = 0;
let pushState: ({ project: string } & PushResult)[] = [];

// Every guard hit is shown in Bekçi's timeline and in the project's events.
onGuardHit((h) => {
  const text =
    h.outcome === 'blocked'
      ? t('{project}: {role} komutu engellendi ({rule}): {command}', { project: h.project, role: roleLabel(h.role), rule: h.rule, command: h.command.slice(0, 160) })
      : h.outcome === 'warned'
        ? t('{project}: {role} durduruldu, emin olması istendi ({rule}): {command}', { project: h.project, role: roleLabel(h.role), rule: h.rule, command: h.command.slice(0, 160) })
        : t('{project}: {role} komutu ikinci kez çalıştırdı, geçti ({rule}): {command}', { project: h.project, role: roleLabel(h.role), rule: h.rule, command: h.command.slice(0, 160) });
  act(text, h.project);
  if (db.projects.get(h.projectId)) runtime(h.projectId).event('guard', text);
  state = { ...state, mood: 'act' };
  bus.send({ type: 'watchdog', state });
});

function act(text: string, project?: string) {
  state.actions = [{ ts: Date.now(), text, project }, ...state.actions].slice(0, 60);
  lastAct = Date.now();
}

const mins = (ms: number) => Math.round(ms / 60_000);

async function tick() {
  const cfg = db.globalSettings.get().watchdog;
  const checks: WatchCheck[] = [];
  if (!cfg.enabled) {
    state = { ...state, mood: 'sleep', checks: [{ id: 'off', label: t('Bekçi kapalı'), level: 'ok', detail: t('Genel ayarlar > Bekçi') }], lastRun: Date.now() };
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
      const tool = a?.tool;
      if (!a || !tool) continue;
      const key = `${rt.project.id}:${role}:${tool.since}`;
      // Keep the entry while the call is the agent's current one, whatever its state: a call behind an
      // approval prompt is mid-turn, and dropping it here makes the next tick ask about it all over again.
      seen.add(key);
      if (a.state !== 'working') continue;
      const age = Date.now() - tool.since;
      const who = `${rt.project.name} · ${roleLabel(role)}`;
      if (age < cfg.toolWarnMin * 60_000) continue;
      long.push(t('{who}: {tool} {n} dk', { who, tool: tool.name, n: mins(age) }));
      const done = handled.get(key);
      if (!done) {
        handled.set(key, 'warn');
        // The aggregate level is computed once per long call further down, so it keeps the worst
        // level seen; setting it here would let a newly started call downgrade an existing alert.
        rt.post({
          sender: 'system',
          recipient: role,
          kind: 'system',
          wake: false,
          steer: true,
          text: `[SelfDrive watchdog] Your ${tool.name} call (${tool.detail.slice(0, 120)}) has been running for ${mins(age)} min. If it hangs or waits for input, stop it and continue another way. If it is legitimately long, say so in one line and keep going.`,
        });
        rt.event('watchdog', `${role}: ${tool.name} running ${mins(age)} min; agent asked whether it hangs`);
        act(t('{who}: {tool} {n} dakikadır sürüyor; ajana takılıp takılmadığı soruldu', { who, tool: tool.name, n: mins(age) }), rt.project.name);
      } else if (done === 'warn' && age >= cfg.toolAlertMin * 60_000) {
        handled.set(key, 'alert');
        rt.requestUser(
          role,
          t('{role} ajanının {tool} çağrısı {n} dakikadır sürüyor:\n\n`{detail}`\n\nAjana {warnMin}. dakikada soruldu; hâlâ bitmedi.', {
            role: roleLabel(role),
            tool: tool.name,
            n: mins(age),
            detail: tool.detail.slice(0, 300),
            warnMin: cfg.toolWarnMin,
          }),
          t('Turu keseyim mi, beklesin mi?'),
          [t('Turu kes ve başka yoldan devam etsin'), t('Beklesin, normal bir iş')],
          true,
        );
        act(t('{who}: {tool} {n} dk — sana soruldu', { who, tool: tool.name, n: mins(age) }), rt.project.name);
      } else if (done === 'alert' && cfg.autoKillMin > 0 && age >= cfg.autoKillMin * 60_000 && rt.settings.fullAuto) {
        handled.set(key, 'kill');
        await a.interrupt().catch(() => {});
        rt.post({
          sender: 'system',
          recipient: role,
          kind: 'system',
          text: `[SelfDrive watchdog] Your ${tool.name} call ran ${mins(age)} min and was interrupted (full-auto). Do not run it the same way again: find out why it hangs (timeouts, waiting for input, a server that never exits) and continue.`,
        });
        rt.event('watchdog', `${role}: ${tool.name} interrupted after ${mins(age)} min (full-auto)`);
        act(t('{who}: {tool} {n} dk sonra kesildi (tam otomatik)', { who, tool: tool.name, n: mins(age) }), rt.project.name);
      }
      toolLevel = handled.get(key) === 'warn' ? (toolLevel === 'alert' ? 'alert' : 'watch') : 'alert';
    }
  }
  for (const k of handled.keys()) if (!seen.has(k)) handled.delete(k);
  checks.push({
    id: 'tools',
    label: t('Uzun süren işler'),
    level: long.length ? toolLevel : 'ok',
    detail: long.length ? long.join(' · ') : t('{n} dakikayı geçen araç çağrısı yok', { n: cfg.toolWarnMin }),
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
        await rt.hold(false, { reason: 'memory', note: t('Bellek baskısı kritik ({memory}); normale dönünce kendiliğinden devam edecek', { memory: memLine }) });
        act(t('{project}: bellek baskısı kritik, duraklatıldı', { project: rt.project.name }), rt.project.name);
      }
    }
  } else {
    pressureSince = null;
    // Recovery needs an uninterrupted normal window: pressure 1 is normal, 0 is unknown and 2+ is a warning.
    // Any other reading restarts the three-minute timer.
    if (pressure === 1) calmSince ??= Date.now();
    else calmSince = null;
    if (memoryHeld.size && calmSince && Date.now() - calmSince > 3 * 60_000) {
      for (const id of [...memoryHeld]) {
        memoryHeld.delete(id);
        // A project deleted while memory-held has no runtime to release; skipping it must not abort
        // recovery for the other projects that are still paused.
        if (!db.projects.get(id)) continue;
        const rt = runtime(id);
        if (rt.project.hold?.reason === 'memory') {
          await rt.unhold('auto');
          act(t('{project}: bellek normale döndü, devam ediyor', { project: rt.project.name }), rt.project.name);
        }
      }
    }
  }
  checks.push({
    id: 'memory',
    label: t('Bellek'),
    // macOS sits at "warn" for long stretches under normal load: only critical counts as a problem.
    level: pressure >= 4 ? 'alert' : 'ok',
    detail:
      (pressure >= 4 ? t('KRİTİK') : pressure === 2 ? t('uyarı seviyesinde') : t('normal')) +
      (memLine ? ` · ${memLine}` : '') +
      (memoryHeld.size ? ` · ${t('{n} proje bellek yüzünden duraklatıldı', { n: memoryHeld.size })}` : ''),
  });

  // ---- usage limits / login ----
  const usage = usageView();
  const limited = usage.filter((u) => u.limitedUntil && u.limitedUntil > Date.now());
  const high = usage.flatMap((u) => u.windows.filter((w) => w.usedPercent >= 85).map((w) => `${u.name} ${w.label.toLowerCase()} %${Math.round(w.usedPercent)}`));
  const expiring = usage.filter((u) => u.loginExpiresAt && u.loginExpiresAt - Date.now() < 3 * 86400_000);
  checks.push({
    id: 'limits',
    label: t('Kullanım limitleri'),
    level: limited.length || expiring.some((u) => u.loginExpiresAt! - Date.now() < 86400_000) ? 'alert' : high.length || expiring.length ? 'watch' : 'ok',
    detail: [
      ...limited.map((u) =>
        t('{name} limiti doldu, {time}\'de devam', { name: u.name, time: new Date(u.limitedUntil!).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) }),
      ),
      ...high,
      ...expiring.map((u) =>
        t('{name} oturumu {date} bitiyor', { name: u.name, date: new Date(u.loginExpiresAt!).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }) }),
      ),
    ].join(' · ') || t('limitler rahat'),
  });

  // ---- backup push (per project, opt-in) ----
  const pushers = db.projects.list().filter((p) => p.settings.autoPush.enabled);
  if (pushers.length) {
    if (Date.now() - lastPushRun > 60_000) {
      lastPushRun = Date.now();
      pushState = [];
      for (const p of pushers) {
        const r = await autoPushProject(p).catch((e) => ({ level: 'alert' as const, text: String(e?.message ?? e), ahead: 0, branch: null }));
        pushState.push({ project: p.name, ...r });
        if (r.text) {
          act(r.text, p.name);
          runtime(p.id).event(r.level === 'ok' ? 'git' : 'notice', r.text);
        }
      }
    }
    checks.push({
      id: 'push',
      label: t('Otomatik push'),
      level: pushState.some((x) => x.level === 'alert') ? 'alert' : pushState.some((x) => x.level === 'watch') ? 'watch' : 'ok',
      detail: pushState
        .map((x) => {
          const p = pushers.find((q) => q.name === x.project);
          if (!x.branch) return t('{project}: takip edilen uzak dal yok, gönderilmiyor', { project: x.project });
          return t('{project}: {n}/{every} commit bekliyor', { project: x.project, n: x.ahead, every: p?.settings.autoPush.every ?? '?' });
        })
        .join(' · '),
    });
  }

  // ---- waiting on the user ----
  const asks = db.projects.list().flatMap((p) => db.attention.open(p.id).map(() => p.name));
  checks.push({
    id: 'asks',
    label: t('Seni bekleyenler'),
    level: asks.length ? 'watch' : 'ok',
    detail: asks.length ? t('{n} uyarı: {projects}', { n: asks.length, projects: [...new Set(asks)].join(', ') }) : t('bekleyen karar yok'),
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
