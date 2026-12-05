import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const realSetTimeout = globalThis.setTimeout;
const sleep = (ms: number) => new Promise((r) => realSetTimeout(r, ms));
const DB_URL = new URL('../../server/db.ts', import.meta.url).href;

const fakeBin = mkdtempSync(join(tmpdir(), 'sd-boot-bin-'));
mkdirSync(fakeBin, { recursive: true });
// The usage poll and an agent both start `codex app-server`; their initialize line tells them apart.
writeFileSync(
  join(fakeBin, 'codex'),
  `#!/bin/sh\nIFS= read -r line\ncase "$line" in\n  *selfdrive-usage*) echo usage >> "$SD_SPAWN_MARKER" ;;\n  *) echo agent >> "$SD_SPAWN_MARKER" ;;\nesac\nexit 1\n`,
);
chmodSync(join(fakeBin, 'codex'), 0o755);
writeFileSync(join(fakeBin, 'claude'), '#!/bin/sh\nexit 1\n');
chmodSync(join(fakeBin, 'claude'), 0o755);
after(() => rmSync(fakeBin, { recursive: true, force: true }));

/** Seed a fresh home with one running project (a fresh child so the DB module is bound to that home). */
function seed(home: string, port: number, repo: string, autoResume: boolean): string {
  const script = `
    const db = await import(process.env.SD_DB_URL);
    const agent = { adapter: 'codex', model: null, effort: null, permission: 'auto' };
    const settings = {
      heartbeatMin: 0, autopilot: false, fullAuto: false, maxAutoWakes: 0,
      agents: { manager: { ...agent }, developer: { ...agent }, auditor: { ...agent } },
      instructions: { manager: '', developer: '', auditor: '' },
      auditor: false, doneChecks: [], skills: [], wipLimit: 1, phaseAdvance: 'ask',
    };
    const p = db.projects.create('boot', process.env.SD_REPO, settings);
    db.globalSettings.set({ ...db.globalSettings.get(), autoResume: process.env.SD_AUTORESUME === '1' });
    const { DatabaseSync } = await import('node:sqlite');
    const s = new DatabaseSync(process.env.SD_DB);
    s.prepare('UPDATE projects SET running = 1, last_active_at = 0 WHERE id = ?').run(p.id);
    s.close();
    console.log(JSON.stringify({ id: p.id }));
  `;
  const res = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: process.cwd(),
    encoding: 'utf8',
    timeout: 30_000,
    env: {
      ...process.env,
      SELFDRIVE_HOME: home,
      SELFDRIVE_PORT: String(port),
      SD_DB_URL: DB_URL,
      SD_DB: join(home, 'selfdrive.db'),
      SD_REPO: repo,
      SD_AUTORESUME: autoResume ? '1' : '0',
    },
  });
  if (res.status !== 0) throw new Error(`setup: seeding ${home} failed:\n${res.stderr?.slice(-1500)}`);
  const line = (res.stdout ?? '').trim().split('\n').pop() ?? '{}';
  return JSON.parse(line).id as string;
}

/** Boot the real daemon on a prepared home; report whether an agent was spawned. */
async function bootWith(home: string, port: number, plan: object | null, autoResume: boolean) {
  mkdirSync(home, { recursive: true });
  seed(home, port, mkdtempSync(join(tmpdir(), `sd-boot-repo-${port}-`)), autoResume);
  if (plan) writeFileSync(join(home, 'restart-plan.json'), JSON.stringify(plan));
  const marker = join(home, 'spawns');

  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      SELFDRIVE_HOME: home,
      SELFDRIVE_PORT: String(port),
      PATH: `${fakeBin}:${process.env.PATH ?? ''}`,
      SD_SPAWN_MARKER: marker,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  let found = false;
  try {
    let up = false;
    for (let i = 0; i < 200 && !up; i++) {
      try {
        await fetch(`http://127.0.0.1:${port}/api/auth/status`);
        up = true;
      } catch {
        await sleep(50);
      }
    }
    if (!up) throw new Error(`setup: the daemon did not listen on ${port}:\n${log.slice(-1500)}`);
    for (let i = 0; i < 50 && !found; i++) {
      await sleep(50);
      try {
        found = readFileSync(marker, 'utf8').split('\n').includes('agent');
      } catch {}
    }
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    for (let i = 0; i < 60 && child.exitCode === null; i++) await sleep(50);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
  return { found, log };
}

test('a stale restart plan does not suppress auto-resume', { timeout: 30_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'sd-boot-stale-'));
  try {
    const r = await bootWith(home, 4407, { at: Date.now() - 2 * 3600_000, projects: [] }, true);
    assert.ok(r.found, `a running project was not resumed because a stale restart plan existed:\n${r.log.slice(-1500)}`);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('control: no restart plan resumes the running project', { timeout: 30_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'sd-boot-none-'));
  try {
    const r = await bootWith(home, 4408, null, true);
    assert.ok(r.found, `control: auto-resume did not run without a plan:\n${r.log.slice(-1500)}`);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('control: autoResume off leaves the project alone', { timeout: 30_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'sd-boot-off-'));
  try {
    const r = await bootWith(home, 4409, { at: Date.now() - 2 * 3600_000, projects: [] }, false);
    assert.equal(r.found, false, 'control: autoResume was off but an agent was started');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
