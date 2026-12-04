import { useEffect, useRef, useState } from 'react';
import type { AgentState, Role } from '../../server/types.ts';
import { useStore } from './store.ts';

/** Per-browser effect settings (Genel ayarlar): edge/card flashes and chimes, for alerts and for turn changes. */
export interface Effects {
  flashAlert: boolean;
  flashTurn: boolean;
  soundAlert: boolean;
  soundTurn: boolean;
  /** 0..1 */
  volume: number;
}
const KEY = 'selfdrive.effects';
const DEFAULTS: Effects = { flashAlert: true, flashTurn: true, soundAlert: true, soundTurn: false, volume: 0.5 };
export function effects(): Effects {
  try {
    const old = localStorage.getItem('selfdrive.flash'); // earlier single switch
    const base = old === 'off' ? { ...DEFAULTS, flashAlert: false, flashTurn: false } : DEFAULTS;
    return { ...base, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return DEFAULTS;
  }
}
export function setEffects(patch: Partial<Effects>) {
  localStorage.setItem(KEY, JSON.stringify({ ...effects(), ...patch }));
  window.dispatchEvent(new Event('selfdrive-effects'));
}
export function useEffects(): [Effects, (p: Partial<Effects>) => void] {
  const [e, setE] = useState(effects);
  useEffect(() => {
    const f = () => setE(effects());
    window.addEventListener('selfdrive-effects', f);
    return () => window.removeEventListener('selfdrive-effects', f);
  }, []);
  return [e, setEffects];
}

// ---------- chimes (synthesised, no audio files) ----------

let ctx: AudioContext | null = null;
/** Browsers only allow sound after a user gesture: unlock the audio context on the first click or key. */
function unlockAudio() {
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
}
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', unlockAudio, { once: false, passive: true });
  window.addEventListener('keydown', unlockAudio, { once: false, passive: true });
}

/** A soft bell: a sine with a little overtone, quick attack, long exponential decay. */
function bell(at: number, freq: number, dur: number, gain: number) {
  if (!ctx) return;
  const out = ctx.createGain();
  out.gain.setValueAtTime(0.0001, at);
  out.gain.exponentialRampToValueAtTime(gain, at + 0.012);
  out.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  out.connect(ctx.destination);
  for (const [mult, level] of [
    [1, 1],
    [2, 0.28],
    [3.01, 0.08],
  ] as const) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = freq * mult;
    g.gain.value = level;
    o.connect(g).connect(out);
    o.start(at);
    o.stop(at + dur + 0.05);
  }
}

/** alert: two-tone "ding-dong" (E6 → B5); turn: a single light "bing" (A6). */
export function chime(kind: 'alert' | 'turn', volume = effects().volume) {
  if (!ctx) {
    try {
      ctx = new AudioContext();
    } catch {
      return;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume();
  const t = ctx.currentTime + 0.02;
  const v = Math.max(0, Math.min(1, volume)) * 0.35;
  if (kind === 'alert') {
    bell(t, 1318.5, 1.1, v);
    bell(t + 0.22, 987.8, 1.5, v * 0.9);
  } else bell(t, 1760, 0.7, v * 0.55);
}

const busy = (s?: AgentState) => s === 'working' || s === 'starting';

/**
 * Edge glow over the whole window: amber (twice) when any project raises a new alert, a faint green when an agent
 * finishes a turn. An alert that arrives while the tab is hidden flashes when the user comes back.
 */
export function ScreenFlash() {
  const byId = useStore((s) => s.byId);
  const [kind, setKind] = useState<{ k: 'alert' | 'turn'; n: number } | null>(null);
  const seen = useRef<Set<number> | null>(null);
  const prev = useRef<Record<string, AgentState>>({});
  const missed = useRef(false);

  const fire = (k: 'alert' | 'turn') => {
    const e = effects();
    // Sound plays even when the tab is in the background: that is when it is most useful.
    if (k === 'alert' ? e.soundAlert : e.soundTurn) chime(k, e.volume);
    if (!(k === 'alert' ? e.flashAlert : e.flashTurn)) return;
    if (k === 'alert' && document.hidden) {
      missed.current = true;
      return;
    }
    // An alert flash is not replaced by a turn flash.
    setKind((cur) => (cur?.k === 'alert' && k === 'turn' ? cur : { k, n: Date.now() }));
  };

  useEffect(() => {
    const ids = new Set<number>();
    for (const p of Object.values(byId)) for (const a of p.attention ?? []) ids.add(a.id);
    if (seen.current && [...ids].some((id) => !seen.current!.has(id))) fire('alert');
    seen.current = ids;

    let ended = false;
    const next: Record<string, AgentState> = {};
    for (const [pid, p] of Object.entries(byId))
      for (const [role, st] of Object.entries(p.agents ?? {})) {
        const key = `${pid}:${role}`;
        next[key] = st.state;
        if (prev.current[key] === 'working' && st.state === 'idle') ended = true;
      }
    if (ended && Object.keys(prev.current).length) fire('turn');
    prev.current = next;
  }, [byId]);

  useEffect(() => {
    const back = () => {
      if (!document.hidden && missed.current) {
        missed.current = false;
        setTimeout(() => fire('alert'), 300);
      }
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);

  useEffect(() => {
    if (!kind) return;
    const t = setTimeout(() => setKind(null), kind.k === 'alert' ? 2200 : 1200);
    return () => clearTimeout(t);
  }, [kind]);

  return kind ? <div key={kind.n} className={`screen-flash ${kind.k}`} aria-hidden /> : null;
}

/** "start" / "end" for a moment after an agent's turn starts or ends, to make its card glow. */
export function useTurnFlash(projectId: string, states: Partial<Record<Role, AgentState>>): Partial<Record<Role, 'start' | 'end'>> {
  const [flash, setFlash] = useState<Partial<Record<Role, 'start' | 'end'>>>({});
  const prev = useRef(states);
  const prevProject = useRef(projectId);
  useEffect(() => {
    // Switching projects (or the first load) is not a turn change.
    if (prevProject.current !== projectId) {
      prevProject.current = projectId;
      prev.current = states;
      setFlash({});
      return;
    }
    const changes: Partial<Record<Role, 'start' | 'end'>> = {};
    for (const [role, st] of Object.entries(states) as [Role, AgentState][]) {
      const was = prev.current[role];
      if (was === undefined) continue;
      if (!busy(was) && st === 'working') changes[role] = 'start';
      // Only a real turn ends with a flash; an agent that just finished starting up does not.
      else if (was === 'working' && st === 'idle') changes[role] = 'end';
    }
    prev.current = states;
    if (!Object.keys(changes).length || !effects().flashTurn) return;
    setFlash((f) => ({ ...f, ...changes }));
    const t = setTimeout(() => setFlash((f) => Object.fromEntries(Object.entries(f).filter(([r]) => !(r in changes)))), 1400);
    return () => clearTimeout(t);
  }, [projectId, states.manager, states.developer, states.auditor]);
  return flash;
}
