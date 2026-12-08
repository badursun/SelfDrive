import { spawn, type ChildProcess } from 'node:child_process';
import { platform } from 'node:os';
import { bus } from './bus.ts';
import * as db from './db.ts';
import { allRuntimes } from './orchestrator.ts';
import { signalChild } from './childSignal.ts';

/**
 * macOS sleep prevention with `caffeinate`, so an unattended run keeps going overnight.
 * -i: no idle sleep, -s: no system sleep on AC power, -d: keep the display on (optional),
 * -w: dies with the daemon, so a crash never leaves the Mac awake forever.
 */
let child: ChildProcess | null = null;
let flags = '';

export function caffeinated() {
  return !!child;
}

export function updateCaffeinate() {
  if (platform() !== 'darwin') return;
  const s = db.globalSettings.get();
  const want = s.caffeinate === 'always' || (s.caffeinate === 'running' && allRuntimes().some((rt) => rt.project.running && rt.isActive()));
  const nextFlags = s.caffeinateDisplay ? '-dis' : '-is';
  if (child && (!want || flags !== nextFlags)) {
    signalChild(child);
    child = null;
  }
  if (want && !child) {
    flags = nextFlags;
    const spawned = spawn('/usr/bin/caffeinate', [flags, '-w', String(process.pid)], { stdio: 'ignore' });
    child = spawned;
    spawned.on('exit', () => {
      // A replacement may already be running when the old process's exit event arrives.
      if (child !== spawned) return;
      child = null;
      broadcastGlobal();
    });
  }
  broadcastGlobal();
}

let last = '';
export function broadcastGlobal() {
  const msg = { type: 'global' as const, settings: db.globalSettings.get(), caffeinated: caffeinated() };
  const key = JSON.stringify(msg);
  if (key === last) return;
  last = key;
  bus.send(msg);
}
