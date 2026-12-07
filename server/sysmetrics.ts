import { execFile } from 'node:child_process';
import { cpus, homedir, loadavg, totalmem, freemem } from 'node:os';
import { promisify } from 'node:util';
import { agentUsage, leftoverSummary } from './processes.ts';
import * as db from './db.ts';

const run = promisify(execFile);
const C = { env: { ...process.env, LC_ALL: 'C', LANG: 'C' } };

/** One reading of the machine, every 5 s; the last 30 minutes are kept. */
export interface MetricSample {
  t: number;
  /** Whole machine, 0–100. */
  cpu: number;
  memUsedMb: number;
  memTotalMb: number;
  swapUsedMb: number;
  /** macOS memory pressure: 1 normal, 2 warn, 4 critical (0 = unknown). */
  pressure: number;
  load1: number;
  /** Every SelfDrive agent and everything it started (ps %CPU, summed; 100 = one core). */
  agentsCpu: number;
  agentsMemMb: number;
  agentsProcs: number;
}
export interface TopProc {
  pid: number;
  name: string;
  cpu: number;
  memMb: number;
}
export interface MetricsView {
  cores: number;
  samples: MetricSample[];
  top: TopProc[];
  disk: { freeGb: number; totalGb: number } | null;
  /** What agents left behind, per project (processes that outlived their script, big temporary folders). */
  leftovers?: { projectId: string; name: string; procs: number; memMb: number; tmpMb: number }[];
}

const KEEP_MS = 30 * 60_000;
const samples: MetricSample[] = [];
let top: TopProc[] = [];
let disk: MetricsView['disk'] = null;
let lastDiskAt = 0;
let prev = cpuTimes();

function cpuTimes() {
  let idle = 0;
  let total = 0;
  for (const c of cpus()) {
    for (const v of Object.values(c.times)) total += v;
    idle += c.times.idle;
  }
  return { idle, total };
}

async function memory(): Promise<{ used: number; pressure: number; swap: number }> {
  try {
    const [{ stdout: vm }, { stdout: sc }] = await Promise.all([
      run('/usr/bin/vm_stat', [], C),
      run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level', 'vm.swapusage'], C),
    ]);
    const page = Number(vm.match(/page size of (\d+)/)?.[1] ?? 4096);
    const n = (k: string) => Number(vm.match(new RegExp(`${k}:\\s+(\\d+)`))?.[1] ?? 0);
    // Same as Activity Monitor's "Memory Used": app (active) + wired + compressed.
    const used = ((n('Pages active') + n('Pages wired down') + n('Pages occupied by compressor')) * page) / 1048576;
    const [lvl, swapLine] = sc.trim().split('\n');
    const swap = Number(swapLine?.match(/used = ([\d.]+)M/)?.[1] ?? 0);
    return { used, pressure: Number(lvl) || 0, swap };
  } catch {
    return { used: (totalmem() - freemem()) / 1048576, pressure: 0, swap: 0 };
  }
}

async function topProcs(): Promise<TopProc[]> {
  const { stdout } = await run('/bin/ps', ['-axo', 'pid=,pcpu=,rss=,comm='], { ...C, maxBuffer: 16 * 1024 * 1024 });
  const rows: TopProc[] = [];
  for (const line of stdout.split('\n')) {
    const m = line.match(/^\s*(\d+)\s+([\d.]+)\s+(\d+)\s+(.*)$/);
    if (m) rows.push({ pid: Number(m[1]), cpu: Number(m[2]), memMb: Math.round(Number(m[3]) / 1024), name: m[4].split('/').pop()!.slice(0, 40) });
  }
  return rows.sort((a, b) => b.cpu - a.cpu || b.memMb - a.memMb).slice(0, 5);
}

async function diskFree(): Promise<MetricsView['disk']> {
  const { stdout } = await run('/bin/df', ['-k', homedir()], C);
  const f = stdout.trim().split('\n').pop()!.split(/\s+/);
  return { totalGb: Math.round(Number(f[1]) / 1048576), freeGb: Math.round(Number(f[3]) / 1048576) };
}

async function sample() {
  const now = cpuTimes();
  const dt = now.total - prev.total;
  const cpu = dt > 0 ? Math.round((1 - (now.idle - prev.idle) / dt) * 1000) / 10 : 0;
  prev = now;
  const mem = await memory();
  const a = agentUsage();
  const at = Date.now();
  samples.push({
    t: at,
    cpu,
    memUsedMb: Math.round(mem.used),
    memTotalMb: Math.round(totalmem() / 1048576),
    swapUsedMb: Math.round(mem.swap),
    pressure: mem.pressure,
    load1: Math.round(loadavg()[0] * 100) / 100,
    agentsCpu: Math.round(a.cpu * 10) / 10,
    agentsMemMb: a.memMb,
    agentsProcs: a.procs,
  });
  while (samples.length && samples[0].t < at - KEEP_MS) samples.shift();
  top = await topProcs().catch(() => top);
  if (!disk || at - lastDiskAt >= 60_000) {
    disk = await diskFree().catch(() => disk);
    lastDiskAt = at;
  }
}

let timer: NodeJS.Timeout | null = null;
export function startMetrics() {
  if (timer) return;
  const tick = () => void sample().catch(() => {}).finally(() => (timer = setTimeout(tick, 5000)));
  tick();
}

export function metrics(since = 0): MetricsView {
  const leftovers = leftoverSummary().map((x) => ({ ...x, name: db.projects.get(x.projectId)?.name ?? x.projectId }));
  return { cores: cpus().length, samples: samples.filter((s) => s.t > since), top, disk, leftovers };
}
