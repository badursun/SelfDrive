import type { Task } from './types.ts';

/** "P03 — …" / "P03-T35 — …" -> "P03" (phases come from the task-title convention). */
export const phaseOf = (title: string) => title.match(/^(P\d{1,3})\b/i)?.[1]?.toUpperCase() ?? null;

export interface PhaseInfo {
  phase: string;
  total: number;
  done: number;
  backlog: number;
  /** todo + in_progress + review */
  active: number;
  blocked: number;
}

/** Per-phase counts, in phase order; plus the current phase (first with unfinished work) and the next one. */
export function phaseStatus(tasks: Task[]) {
  const map = new Map<string, PhaseInfo>();
  for (const t of tasks) {
    const ph = phaseOf(t.title);
    if (!ph) continue;
    const e = map.get(ph) ?? { phase: ph, total: 0, done: 0, backlog: 0, active: 0, blocked: 0 };
    e.total++;
    if (t.status === 'done') e.done++;
    else if (t.status === 'backlog') e.backlog++;
    else if (t.status === 'blocked') e.blocked++;
    else e.active++;
    map.set(ph, e);
  }
  const phases = [...map.values()].sort((a, b) => a.phase.localeCompare(b.phase, 'en', { numeric: true }));
  const current = phases.find((p) => p.done < p.total) ?? null;
  const next = current ? (phases.slice(phases.indexOf(current) + 1).find((p) => p.backlog > 0) ?? null) : null;
  return { phases, current, next };
}

/** How many times the auditor (or manager) sent a task back: verdicts fail / needs_evidence. */
export const reworkCount = (verdicts: { verdict?: string }[]) => verdicts.filter((v) => v.verdict === 'fail' || v.verdict === 'needs_evidence').length;
