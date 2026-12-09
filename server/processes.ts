import { execFile } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { bus } from './bus.ts';
import { DATA_DIR } from './config.ts';
import { allRuntimes } from './orchestrator.ts';
import { removeTmp, staleTmp, tmpInfo } from './tmpfiles.ts';
import { ROLES, type AgentProcesses, type LeftProc, type ProcInfo, type ProjectProcesses, type ProjectTmp, type Role } from './types.ts';

const run = promisify(execFile);

interface Row {
  pid: number;
  ppid: number;
  ageSec: number;
  cpu: number;
  rssKb: number;
  command: string;
}

/** ps etime: [[dd-]hh:]mm:ss */
function etimeToSec(s: string): number {
  const [d, rest] = s.includes('-') ? s.split('-') : ['0', s];
  const parts = rest.split(':').map(Number);
  while (parts.length < 3) parts.unshift(0);
  return Number(d) * 86400 + parts[0] * 3600 + parts[1] * 60 + parts[2];
}

async function psTable(): Promise<Map<number, Row>> {
  // Fixed C locale: with a Turkish locale ps prints "0,5" for CPU and nothing would parse.
  const { stdout } = await run('/bin/ps', ['-axo', 'pid=,ppid=,etime=,pcpu=,rss=,command='], {
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, LC_ALL: 'C', LANG: 'C' },
  });
  const rows = new Map<number, Row>();
  for (const line of stdout.split('\n')) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+(\d+)\s+(.*)$/);
    if (!m) continue;
    rows.set(Number(m[1]), { pid: Number(m[1]), ppid: Number(m[2]), ageSec: etimeToSec(m[3]), cpu: Number(m[4]), rssKb: Number(m[5]), command: m[6] });
  }
  return rows;
}

/** Listening TCP ports per pid, for the processes we care about only. */
async function listenPorts(pids: number[]): Promise<Map<number, number[]>> {
  const out = new Map<number, number[]>();
  if (!pids.length) return out;
  try {
    // lsof lives in /usr/sbin on macOS and /usr/bin on Linux; resolve it through PATH.
    const { stdout } = await run('lsof', ['-nP', '-a', '-iTCP', '-sTCP:LISTEN', '-Fpn', '-p', pids.join(',')], {
      timeout: 5000,
      env: { ...process.env, LC_ALL: 'C', LANG: 'C' },
    });
    let pid = 0;
    for (const line of stdout.split('\n')) {
      if (line.startsWith('p')) pid = Number(line.slice(1));
      else if (line.startsWith('n')) {
        const port = Number(line.split(':').pop());
        if (pid && port) out.set(pid, [...new Set([...(out.get(pid) ?? []), port])]);
      }
    }
  } catch {
    /* lsof exits 1 when nothing listens */
  }
  return out;
}

function classify(cmd: string): ProcInfo['kind'] {
  const c = cmd.toLowerCase();
  if (/caffeinate|spawn-helper|\/statusline\.mjs|codex-notify\.mjs|curl .*\/hook\//.test(c)) return 'system';
  // The agent binary comes first: Claude/Codex launch arguments mention their MCP servers ("--mcp-config",
  // "mcp_servers"), but those processes are agents, not MCP servers.
  if (/(^|\/)(claude|codex|opencode)(\s|$)|app-server/.test(c)) return 'agent';
  if (/\bmcp\b|mcp-server|modelcontextprotocol|node_repl|cua_repl|computer-use/.test(c)) return 'mcp';
  if (/(^|\/)(zsh|bash|sh)\s+-c|(^|\/)(zsh|bash|sh)\s+-lc/.test(c)) return 'shell';
  if (/\b(vite|next|webpack|serve|http\.server|nodemon|tsx watch|uvicorn|gunicorn|rails s|go run|cargo run|docker compose up)\b/.test(c)) return 'server';
  return 'process';
}

/** Everything running under one root pid, as a depth-first list. */
function descendants(root: number, rows: Map<number, Row>): { row: Row; depth: number }[] {
  const children = new Map<number, Row[]>();
  for (const r of rows.values()) {
    const list = children.get(r.ppid);
    if (list) list.push(r);
    else children.set(r.ppid, [r]);
  }
  const out: { row: Row; depth: number }[] = [];
  const walk = (pid: number, depth: number) => {
    for (const c of (children.get(pid) ?? []).sort((a, b) => a.pid - b.pid)) {
      out.push({ row: c, depth });
      if (depth < 12) walk(c.pid, depth + 1);
    }
  };
  walk(root, 1);
  return out;
}

/** A left-behind headless browser serves nobody: SelfDrive stops it after this long. */
export const BROWSER_REAP = { ms: 10 * 60_000 }; // mutable for tests
const KNOWN_FILE = join(DATA_DIR, 'agent-processes.json');
/** ps reports age in whole seconds; a pid whose start moved more than this is a different process (pid reuse). */
const START_SLACK_MS = 3000;
const TMP_EVERY_MS = 10 * 60_000;

/** A headless/automation browser: the user's own browser never runs with these flags under an agent. */
export function isAutomationBrowser(cmd: string) {
  const exe = cmd.split(/\s--/)[0].toLowerCase();
  return /chrom(e|ium)|headless_shell|msedge|firefox|webkit/.test(exe) && /--headless|--remote-debugging-(port|pipe)|--marionette/.test(cmd);
}

/**
 * Every process seen under an agent, remembered by pid and start time. A process whose parent dies is
 * re-parented to init and drops out of the agent's tree; this is how SelfDrive still knows whose it is.
 * Kept on disk so a daemon restart (which ends the agents and orphans their children) does not forget them.
 */
interface Known {
  projectId: string;
  role: Role;
  start: number;
  leftAt: number | null;
}
let known: Map<number, Known> | null = null;
let knownKey = '';

function loadKnown(): Map<number, Known> {
  const m = new Map<number, Known>();
  try {
    const raw = JSON.parse(readFileSync(KNOWN_FILE, 'utf8'));
    for (const [pid, k] of Object.entries<any>(raw ?? {}))
      if (k && typeof k.projectId === 'string' && ROLES.includes(k.role) && Number.isFinite(k.start))
        m.set(Number(pid), { projectId: k.projectId, role: k.role, start: k.start, leftAt: Number.isFinite(k.leftAt) ? k.leftAt : null });
  } catch {}
  return m;
}

function saveKnown(m: Map<number, Known>) {
  const key = JSON.stringify([...m.entries()].map(([pid, k]) => [pid, k.projectId, k.role, k.start, k.leftAt]));
  if (key === knownKey) return;
  knownKey = key;
  try {
    const tmp = `${KNOWN_FILE}.tmp`;
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(m)), { mode: 0o600 });
    renameSync(tmp, KNOWN_FILE);
  } catch {}
}

const startOf = (r: Row, now: number) => now - r.ageSec * 1000;

const last = new Map<string, string>();
/** pid -> project id, so a kill request can be checked against the project that owns the process. */
let owners = new Map<number, string>();
/** Left-behind root -> every pid under it at the last poll (not every program ends its children with it). */
let subtrees = new Map<number, number[]>();
/** pids SelfDrive itself is stopping: pid -> [start, SIGKILL deadline]. */
const reaping = new Map<number, { start: number; killAt: number }>();
const tmpCache = new Map<string, ProjectTmp>();
/** Command lines of the last poll: a temporary entry a running process names is never removed. */
let lastCommands: string[] = [];
const tmpBusy = new Set<string>();

export function processOwner(pid: number) {
  return owners.get(pid) ?? null;
}

let usage = { cpu: 0, memMb: 0, procs: 0 };
/** Everything SelfDrive's agents are running right now (agents themselves and what they left behind), summed. */
export function agentUsage() {
  return usage;
}

const latest = new Map<string, ProjectProcesses>();
let leftNow = new Map<string, LeftProc[]>();

/** What an agent left behind in one project, for prompts and tools. */
export function leftBehind(projectId: string): LeftProc[] {
  return leftNow.get(projectId) ?? [];
}

function emit(id: string, view: ProjectProcesses) {
  latest.set(id, view);
  // Only tell the browser when the set of processes changes (age/cpu tick every poll).
  const key = JSON.stringify([
    view.agents.map((a) => [a.rootPid, a.processes.map((p) => [p.pid, p.ports.join(',')])]),
    view.left.map((l) => [l.pid, l.procs, l.reapAt]),
    view.tmp && [view.tmp.sizeMb, view.tmp.entries, view.tmp.stale],
  ]);
  if (last.get(id) === key) return;
  last.set(id, key);
  bus.send({ type: 'processes', projectId: id, agents: view.agents, left: view.left, tmp: view.tmp });
}

function event(projectId: string, text: string) {
  allRuntimes()
    .find((rt) => rt.project.id === projectId)
    ?.event('control', text);
}

/** Stop a process SelfDrive itself decided to stop: TERM now, KILL if it is still the same process 15 s later. */
function reap(pid: number, start: number) {
  if (reaping.has(pid)) return;
  try {
    process.kill(pid, 'SIGTERM');
    reaping.set(pid, { start, killAt: Date.now() + 15_000 });
  } catch {}
}

/** Stop a left-behind process and everything under it. */
function reapTree(root: number) {
  for (const pid of [root, ...(subtrees.get(root) ?? [])]) {
    const k = known?.get(pid);
    if (k) reap(pid, k.start);
  }
}

function refreshTmp(projectId: string, commands: string[]) {
  const prev = tmpCache.get(projectId);
  if (tmpBusy.has(projectId) || (prev && Date.now() - prev.checkedAt < TMP_EVERY_MS)) return;
  tmpBusy.add(projectId);
  // Clear what is stale first, then measure what is left.
  const gone = removeTmp(projectId, staleTmp(projectId, commands));
  if (gone) event(projectId, `cleared ${gone} stale item(s) from the agents' temporary folder`);
  void tmpInfo(projectId, commands)
    .then((info) => tmpCache.set(projectId, info))
    .catch(() => {})
    .finally(() => tmpBusy.delete(projectId));
}

/** Recount a project's temporary folder on the next poll (after the user or an agent cleared it). */
export function invalidateTmp(projectId: string) {
  tmpCache.delete(projectId);
}

export async function collectProcesses() {
  known ??= loadKnown();
  const live = allRuntimes().filter((rt) => ROLES.some((r) => rt.agents[r]?.pid()));
  if (!live.length && !known.size && !reaping.size) {
    usage = { cpu: 0, memMb: 0, procs: 0 };
    if (!last.size) return;
    // One empty snapshot so the UI drops the process rows, then clear the change-detection keys. `last` is not
    // a record of live processes: leaving it set keeps spawning `ps` every 3 s for the daemon's whole lifetime.
    for (const id of [...last.keys()]) {
      const view = { agents: [], left: [], tmp: tmpCache.get(id) ?? null };
      latest.set(id, view);
      bus.send({ type: 'processes', projectId: id, ...view });
    }
    last.clear();
    owners.clear();
    leftNow = new Map();
    return;
  }
  const rows = await psTable();
  const now = Date.now();
  const sum = { cpu: 0, memMb: 0, procs: 0 };
  const add = (r: Row) => {
    sum.cpu += r.cpu;
    sum.memMb += r.rssKb / 1024;
    sum.procs++;
  };
  const nextOwners = new Map<number, string>();
  const perProject = new Map<string, AgentProcesses[]>();
  const inTree = new Set<number>();
  const allPids: number[] = [];

  for (const [pid, r] of reaping) {
    const row = rows.get(pid);
    if (!row || Math.abs(startOf(row, now) - r.start) > START_SLACK_MS) reaping.delete(pid);
    else if (now >= r.killAt) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
      reaping.delete(pid);
    }
  }

  for (const rt of allRuntimes()) {
    const agents: AgentProcesses[] = [];
    for (const role of ROLES) {
      const root = rt.agents[role]?.pid() ?? null;
      const list = root ? descendants(root, rows) : [];
      for (const { row } of list) {
        nextOwners.set(row.pid, rt.project.id);
        allPids.push(row.pid);
        inTree.add(row.pid);
        const k = known.get(row.pid);
        const start = startOf(row, now);
        if (!k || Math.abs(k.start - start) > START_SLACK_MS) known.set(row.pid, { projectId: rt.project.id, role, start, leftAt: null });
        else {
          k.projectId = rt.project.id;
          k.role = role;
          k.leftAt = null;
        }
      }
      if (root) {
        nextOwners.set(root, rt.project.id);
        inTree.add(root);
      }
      for (const r of [rows.get(root ?? -1), ...list.map((x) => x.row)]) if (r) add(r);
      agents.push({
        role,
        rootPid: root,
        processes: list.map(({ row, depth }) => ({
          pid: row.pid,
          ppid: row.ppid,
          depth,
          command: row.command,
          kind: classify(row.command),
          ageSec: row.ageSec,
          cpu: row.cpu,
          memMb: Math.round(row.rssKb / 1024),
          ports: [],
        })),
      });
    }
    perProject.set(rt.project.id, agents);
  }

  // Left behind: remembered, still the same process, no longer under any agent.
  const left = new Set<number>();
  for (const [pid, k] of known) {
    const row = rows.get(pid);
    if (!row || Math.abs(startOf(row, now) - k.start) > START_SLACK_MS) {
      known.delete(pid);
      continue;
    }
    if (inTree.has(pid)) continue;
    k.leftAt ??= now;
    left.add(pid);
  }
  // What a left-behind process starts later (a browser's new renderer) is its, too.
  for (const pid of [...left]) {
    const k = known.get(pid)!;
    for (const { row } of descendants(pid, rows)) {
      if (left.has(row.pid) || inTree.has(row.pid)) continue;
      known.set(row.pid, { projectId: k.projectId, role: k.role, start: startOf(row, now), leftAt: now });
      left.add(row.pid);
    }
  }
  const leftByProject = new Map<string, LeftProc[]>();
  const nextSubtrees = new Map<number, number[]>();
  for (const pid of left) {
    const k = known.get(pid)!;
    const row = rows.get(pid)!;
    nextOwners.set(pid, k.projectId);
    allPids.push(pid);
    add(row);
    if (left.has(row.ppid)) continue; // counted in its left-behind parent
    const sub = descendants(pid, rows).map((x) => x.row);
    nextSubtrees.set(pid, sub.map((r) => r.pid));
    const browser = isAutomationBrowser(row.command);
    const entry: LeftProc = {
      pid,
      role: k.role,
      command: row.command,
      kind: browser ? 'browser' : classify(row.command),
      ageSec: row.ageSec,
      leftAt: k.leftAt ?? now,
      procs: 1 + sub.length,
      cpu: row.cpu + sub.reduce((n, r) => n + r.cpu, 0),
      memMb: Math.round((row.rssKb + sub.reduce((n, r) => n + r.rssKb, 0)) / 1024),
      ports: [],
      reapAt: browser ? (k.leftAt ?? now) + BROWSER_REAP.ms : null,
    };
    if (entry.reapAt !== null && now >= entry.reapAt && !reaping.has(pid)) {
      subtrees.set(pid, nextSubtrees.get(pid)!);
      reapTree(pid);
      event(k.projectId, `stopped a headless browser the ${k.role} left behind (pid ${pid}, ${entry.procs} process(es), ${entry.memMb} MB, left ${Math.round((now - entry.leftAt) / 60_000)} min ago)`);
    }
    const list = leftByProject.get(k.projectId) ?? [];
    list.push(entry);
    leftByProject.set(k.projectId, list);
  }
  subtrees = nextSubtrees;
  saveKnown(known);

  usage = { cpu: sum.cpu, memMb: Math.round(sum.memMb), procs: sum.procs };
  const ports = await listenPorts(allPids);
  owners = nextOwners;
  leftNow = leftByProject;
  const commands = [...rows.values()].map((r) => r.command);
  lastCommands = commands;
  for (const id of new Set([...perProject.keys(), ...leftByProject.keys()])) {
    const agents = perProject.get(id) ?? [];
    for (const a of agents) for (const p of a.processes) p.ports = ports.get(p.pid) ?? [];
    const l = (leftByProject.get(id) ?? []).sort((a, b) => b.memMb - a.memMb);
    for (const x of l) x.ports = ports.get(x.pid) ?? [];
    if (agents.length) refreshTmp(id, commands);
    emit(id, { agents, left: l, tmp: tmpCache.get(id) ?? null });
  }
}

/**
 * Stop what an agent left behind in a project: one process (and what runs under it) or all of them.
 * TERM first, KILL 15 s later if it is still the same process. Returns how many were stopped.
 */
export function stopLeft(projectId: string, pid?: number): number {
  const targets = leftBehind(projectId).filter((l) => pid === undefined || l.pid === pid);
  for (const l of targets) reapTree(l.pid);
  return targets.length;
}

/** Remove temporary entries idle for `idleMs` that no running process names. */
export function cleanTmp(projectId: string, idleMs: number): number {
  const n = removeTmp(projectId, staleTmp(projectId, lastCommands, idleMs));
  invalidateTmp(projectId);
  return n;
}

/** Every project with something left behind (processes, or a temporary folder of 512 MB or more). */
export function leftoverSummary(): { projectId: string; procs: number; memMb: number; tmpMb: number }[] {
  const ids = new Set([...leftNow.keys(), ...tmpCache.keys()]);
  return [...ids]
    .map((projectId) => {
      const left = leftNow.get(projectId) ?? [];
      return {
        projectId,
        procs: left.reduce((n, l) => n + l.procs, 0),
        memMb: left.reduce((n, l) => n + l.memMb, 0),
        tmpMb: tmpCache.get(projectId)?.sizeMb ?? 0,
      };
    })
    .filter((x) => x.procs > 0 || x.tmpMb >= 512);
}

/** Fresh numbers (cpu, age) for one project, on request from the UI. */
export function latestProcesses(projectId: string): ProjectProcesses {
  return latest.get(projectId) ?? { agents: [], left: [], tmp: tmpCache.get(projectId) ?? null };
}

let timer: NodeJS.Timeout | null = null;
export function startProcessWatch() {
  if (timer) return;
  const tick = () =>
    collectProcesses()
      .catch(() => {})
      .finally(() => {
        timer = setTimeout(tick, 3000);
      });
  tick();
}
