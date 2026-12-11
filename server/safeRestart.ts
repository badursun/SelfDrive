import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bus } from './bus.ts';
import { DATA_DIR } from './config.ts';
import { allRuntimes, runtime } from './orchestrator.ts';
import type { Project, Role } from './types.ts';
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
  const paused = new Map<string, number>();
  const pauseNote = t('Güvenli yeniden başlatma için duraklatıldı');
  const ownPause = (id: string, hold: Project['hold']) =>
    hold != null && hold.note === pauseNote && hold.since === paused.get(id);
  const rememberPause = (id: string, hold: Project['hold']) => {
    if (hold?.note === pauseNote) paused.set(id, hold.since);
  };
  let published = false;
  try {
    for (const rt of live) {
      if (rt.project.hold) continue;
      try {
        await rt.hold(false, { note: pauseNote });
      } finally {
        // hold() can persist the pause before a subsequent side effect throws.
        rememberPause(rt.project.id, rt.project.hold);
      }
    }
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
    // A replacement hold added while waiting also belongs to the user/automatic policy, not the restart.
    for (const [i, rt] of live.entries()) {
      if (rt.project.hold && !ownPause(rt.project.id, rt.project.hold)) plan[i].wasHeld = true;
    }
    writePlan(plan);
    published = true;
    set({ phase: 'restarting', detail: t('SelfDrive yeniden başlatılıyor'), waiting: [] });
    await (opts.restart ?? restartProcess)();
  } catch (e) {
    if (published) {
      try { rmSync(PLAN, { force: true }); }
      catch (cleanup) { console.error('[safe-restart] removing failed plan:', cleanup); }
    }
    // Restore only the pauses this attempt made, not user/automatic pauses that replaced them.
    for (const p of plan) {
      const since = paused.get(p.id);
      if (since === undefined || p.wasHeld) continue;
      try {
        const rt = runtime(p.id);
        if (!ownPause(p.id, rt.project.hold)) continue;
        try { await rt.resumeRoles(p.roles); }
        finally {
          if (ownPause(p.id, rt.project.hold)) await rt.unhold('auto');
        }
      } catch (restore) { console.error('[safe-restart] restoring', p.name, restore); }
    }
    set({ phase: 'idle', detail: t('Durduruldu: {error}', { error: e instanceof Error ? e.message : String(e) }), waiting: [] });
    throw e;
  }
}

/** Publish a complete plan on the same filesystem; boot never sees a partial JSON file. */
function writePlan(projects: { id: string; name: string; wasHeld: boolean; roles: Role[] }[]) {
  const dir = mkdtempSync(join(DATA_DIR, '.restart-plan-'));
  try {
    const path = join(dir, 'plan.json');
    writeFileSync(path, JSON.stringify({ at: Date.now(), projects }, null, 2), { mode: 0o600 });
    renameSync(path, PLAN);
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); }
    catch (cleanup) { console.error('[safe-restart] removing temporary plan:', cleanup); }
  }
}

/** Start a detached helper that waits for this daemon to exit, then runs the same command again; then exit. */
async function restartProcess() {
  const log = openSync(join(DATA_DIR, 'daemon.log'), 'a');
  try {
    const cmd = [process.execPath, ...process.execArgv, ...process.argv.slice(1)].map((a) => `'${a.replace(/'/g, `'\\''`)}'`).join(' ');
    const helper = spawn('/bin/sh', ['-c', `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.3; done; exec ${cmd}`], {
      cwd: process.cwd(),
      env: process.env,
      detached: true,
      stdio: ['ignore', log, log],
    });
    await once(helper, 'spawn'); // rejects on spawn error; never stop the daemon without a helper
    helper.unref();
  } finally {
    closeSync(log);
  }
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
