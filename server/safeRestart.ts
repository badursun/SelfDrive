import { spawn } from 'node:child_process';
import { existsSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bus } from './bus.ts';
import { DATA_DIR } from './config.ts';
import { allRuntimes, runtime } from './orchestrator.ts';
import type { Role } from './types.ts';
import { t } from './i18n.ts';

/**
 * "Güvenli güncelleme": restart the daemon without losing work.
 * 1. Every project with live agents is paused (agents bring their step to a safe point; see ProjectRuntime.hold).
 * 2. When all have settled (or after a timeout, by interrupting), the plan is written to restart-plan.json.
 * 3. A detached helper waits for this process to exit and starts the daemon again with the same command.
 * 4. The new daemon reads the plan, opens those projects' agents on their saved sessions and lifts the pauses
 *    it made (a project the user had paused stays paused).
 */
export interface UpdateState {
  phase: 'idle' | 'pausing' | 'restarting' | 'resuming';
  detail: string;
  /** Projects still settling while pausing. */
  waiting: string[];
  since: number | null;
  /** Set when a safe restart has just finished (phase idle): the UI shows its "done" note from this, not from `detail`. */
  done?: boolean;
}

const PLAN = join(DATA_DIR, 'restart-plan.json');
let state: UpdateState = { phase: 'idle', detail: '', waiting: [], since: null };

function set(next: Partial<UpdateState>) {
  state = { ...state, ...next };
  bus.send({ type: 'update', state });
}
export const updateState = () => state;

/**
 * opts.restart replaces the plain restart (an update that switches the code and exits by itself). If it fails, the
 * plan is dropped and the projects this call paused are resumed: a failed update must not leave work stopped.
 */
export async function safeRestart(opts: { timeoutMin?: number; restart?: () => Promise<void> } = {}) {
  if (state.phase !== 'idle') throw new Error(t('Güvenli güncelleme zaten sürüyor'));
  const live = allRuntimes().filter((rt) => rt.isActive());
  // Only the agents that were actually running come back (a stopped manager stays stopped).
  const plan = live.map((rt) => ({ id: rt.project.id, name: rt.project.name, wasHeld: !!rt.project.hold, roles: rt.runningRoles() }));
  set({ phase: 'pausing', detail: live.length ? t('Projeler duraklatılıyor') : t('Çalışan proje yok'), waiting: [], since: Date.now(), done: false });
  try {
    for (const rt of live) if (!rt.project.hold) await rt.hold(false, { note: t('Güvenli yeniden başlatma için duraklatıldı') });
    const deadline = Date.now() + (opts.timeoutMin ?? 15) * 60_000;
    for (;;) {
      const waiting = live.filter((rt) => rt.project.hold?.state === 'pausing' && rt.isActive()).map((rt) => rt.project.name);
      if (!waiting.length) break;
      if (Date.now() > deadline) {
        // Waited long enough: cut the remaining turns (they were told to stop; this is the fallback).
        for (const rt of live) if (rt.project.hold?.state === 'pausing') await rt.hold(true);
        break;
      }
      set({ detail: t('Ajanlar işini güvenli noktaya getiriyor: {projects}', { projects: waiting.join(', ') }), waiting });
      await new Promise((r) => setTimeout(r, 1000));
    }
  } catch (e: any) {
    // A pause can fail after earlier projects were already held. Undo those holds: a failed safe restart
    // must not leave work stopped. A pause the user made before this attempt stays in place.
    for (const p of plan) {
      if (p.wasHeld) continue;
      try {
        const rt = runtime(p.id);
        await rt.resumeRoles(p.roles);
        await rt.unhold('auto');
      } catch {}
    }
    set({ phase: 'idle', detail: t('Durduruldu: {error}', { error: e.message }), waiting: [] });
    throw e;
  }
  writeFileSync(PLAN, JSON.stringify({ at: Date.now(), projects: plan }, null, 2));
  set({ phase: 'restarting', detail: t('SelfDrive yeniden başlatılıyor'), waiting: [] });
  if (!opts.restart) return restartProcess();
  try {
    await opts.restart();
  } catch (e: any) {
    rmSync(PLAN, { force: true });
    for (const p of plan) {
      if (p.wasHeld) continue;
      try {
        const rt = runtime(p.id);
        await rt.resumeRoles(p.roles);
        await rt.unhold('auto');
      } catch {}
    }
    set({ phase: 'idle', detail: t('Durduruldu: {error}', { error: e.message }), waiting: [] });
    throw e;
  }
}

/** Start a detached helper that waits for this daemon to exit, then runs the same command again; then exit. */
function restartProcess() {
  const log = openSync(join(DATA_DIR, 'daemon.log'), 'a');
  const cmd = [process.execPath, ...process.execArgv, ...process.argv.slice(1)].map((a) => `'${a.replace(/'/g, `'\\''`)}'`).join(' ');
  const helper = spawn('/bin/sh', ['-c', `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.3; done; exec ${cmd}`], {
    cwd: process.cwd(),
    env: process.env,
    detached: true,
    stdio: ['ignore', log, log],
  });
  helper.unref();
  // Graceful stop (agents saved), exactly like Ctrl+C.
  setTimeout(() => process.kill(process.pid, 'SIGTERM'), 300);
}

export const hasRestartPlan = () => existsSync(PLAN);

/** On boot: finish a restart that a previous daemon started. */
export async function resumeAfterRestart(): Promise<boolean> {
  if (!existsSync(PLAN)) return false;
  let plan: { at: number; projects: { id: string; name: string; wasHeld: boolean; roles: Role[] }[] } | null = null;
  try {
    plan = JSON.parse(readFileSync(PLAN, 'utf8'));
  } catch {
    // An unreadable plan cannot say which projects were running; boot's auto-resume is the fallback.
  } finally {
    rmSync(PLAN, { force: true });
  }
  if (!plan || !Array.isArray(plan.projects) || typeof plan.at !== 'number' || Date.now() - plan.at > 30 * 60_000)
    return false; // stale or malformed: nothing to resume
  // A malformed record (null, no id) names no project: skip it. If every record is malformed the plan says
  // nothing usable and boot's auto-resume decides; an empty list is a valid plan (nothing was running).
  const projects = plan.projects.filter((p) => !!p && typeof p === 'object' && typeof p.id === 'string');
  if (plan.projects.length && !projects.length) return false;
  set({ phase: 'resuming', detail: t('Ajanlar kayıtlı oturumlarıyla açılıyor'), waiting: [], since: Date.now(), done: false });
  let resumed = 0;
  for (const p of projects) {
    try {
      const rt = runtime(p.id);
      // A plan from an older daemon has no role list: open the project as a whole.
      if (Array.isArray(p.roles)) await rt.resumeRoles(p.roles);
      else await rt.run();
      if (!p.wasHeld) await rt.unhold('auto');
      rt.event('project', 'resumed after a safe restart');
      resumed++;
    } catch (e: any) {
      console.error('[safe-restart]', p.name, e.message);
    }
  }
  // Projects whose recovery steps completed; resumeRoles/run report a single agent's start failure themselves.
  set({ phase: 'idle', detail: t('Güncelleme tamamlandı ({n} proje devam ediyor)', { n: resumed }), waiting: [], since: Date.now(), done: true });
  return true;
}
