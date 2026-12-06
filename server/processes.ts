import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { bus } from './bus.ts';
import { allRuntimes } from './orchestrator.ts';
import { ROLES, type AgentProcesses, type ProcInfo } from './types.ts';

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
  if (/\bmcp\b|mcp-server|modelcontextprotocol|node_repl|cua_repl|computer-use/.test(c)) return 'mcp';
  if (/(^|\/)(claude|codex|opencode)(\s|$)|app-server/.test(c)) return 'agent';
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

const last = new Map<string, string>();
/** pid -> project id, so a kill request can be checked against the project that owns the process. */
let owners = new Map<number, string>();

export function processOwner(pid: number) {
  return owners.get(pid) ?? null;
}

let usage = { cpu: 0, memMb: 0, procs: 0 };
/** Everything SelfDrive's agents are running right now (agents themselves included), summed. */
export function agentUsage() {
  return usage;
}

export async function collectProcesses() {
  const live = allRuntimes().filter((rt) => ROLES.some((r) => rt.agents[r]?.pid()));
  if (!live.length) {
    usage = { cpu: 0, memMb: 0, procs: 0 };
    if (!last.size) return;
    // One empty snapshot so the UI drops the process rows, then clear the change-detection keys. `last` is not
    // a record of live processes: leaving it set keeps spawning `ps` every 3 s for the daemon's whole lifetime.
    for (const id of [...last.keys()]) {
      latest.set(id, { type: 'processes', projectId: id, agents: [] });
      bus.send({ type: 'processes', projectId: id, agents: [] });
    }
    last.clear();
    owners.clear();
    return;
  }
  const rows = await psTable();
  const sum = { cpu: 0, memMb: 0, procs: 0 };
  const nextOwners = new Map<number, string>();
  const perProject: { id: string; agents: AgentProcesses[] }[] = [];
  const allPids: number[] = [];
  for (const rt of allRuntimes()) {
    const agents: AgentProcesses[] = [];
    for (const role of ROLES) {
      const root = rt.agents[role]?.pid() ?? null;
      const list = root ? descendants(root, rows) : [];
      for (const { row } of list) {
        nextOwners.set(row.pid, rt.project.id);
        allPids.push(row.pid);
      }
      if (root) nextOwners.set(root, rt.project.id);
      for (const r of [rows.get(root ?? -1), ...list.map((x) => x.row)]) {
        if (!r) continue;
        sum.cpu += r.cpu;
        sum.memMb += r.rssKb / 1024;
        sum.procs++;
      }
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
    perProject.push({ id: rt.project.id, agents });
  }
  usage = { cpu: sum.cpu, memMb: Math.round(sum.memMb), procs: sum.procs };
  const ports = await listenPorts(allPids);
  owners = nextOwners;
  for (const { id, agents } of perProject) {
    for (const a of agents) for (const p of a.processes) p.ports = ports.get(p.pid) ?? [];
    // Only tell the browser when the set of processes changes (age/cpu tick every poll).
    const key = JSON.stringify(agents.map((a) => [a.rootPid, a.processes.map((p) => [p.pid, p.ports.join(',')])]));
    const msg = { type: 'processes' as const, projectId: id, agents };
    latest.set(id, msg);
    if (last.get(id) !== key) {
      last.set(id, key);
      bus.send(msg);
    }
  }
}

const latest = new Map<string, { type: 'processes'; projectId: string; agents: AgentProcesses[] }>();

/** Fresh numbers (cpu, age) for one project, on request from the UI. */
export function latestProcesses(projectId: string) {
  return latest.get(projectId)?.agents ?? [];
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
