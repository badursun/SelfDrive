import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { translate } from '../../i18n/index.ts';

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
function seed(home: string, port: number, repo: string, autoResume: boolean, hold: boolean): string {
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
    // The pause a safe restart leaves on a project before the daemon goes down.
    if (process.env.SD_HOLD === '1')
      s.prepare('UPDATE projects SET hold = ? WHERE id = ?').run(JSON.stringify({ state: 'paused', since: 0, interrupted: [], reason: 'user', resumeAt: null, note: 'safe restart' }), p.id);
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
      SD_HOLD: hold ? '1' : '0',
    },
  });
  if (res.status !== 0) throw new Error(`setup: seeding ${home} failed:\n${res.stderr?.slice(-1500)}`);
  const line = (res.stdout ?? '').trim().split('\n').pop() ?? '{}';
  return JSON.parse(line).id as string;
}

/** A port nothing listens on now: fixed test ports collide with real dev servers on the same machine. */
const freePort = () =>
  new Promise<number>((ok, fail) => {
    const s = createServer();
    s.once('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => ok(port));
    });
  });

/**
 * Boot the real daemon on a prepared home; report whether an agent was spawned. With `inspect`, also the safe-restart
 * update state once it settled (local API of this isolated daemon) and the project's stored hold after shutdown.
 */
async function bootWith(
  home: string,
  port: number,
  plan: object | ((projectId: string) => object) | null,
  autoResume: boolean,
  opts: { hold?: boolean; inspect?: boolean } = {},
) {
  mkdirSync(home, { recursive: true });
  const id = seed(home, port, mkdtempSync(join(tmpdir(), `sd-boot-repo-${port}-`)), autoResume, !!opts.hold);
  if (plan) writeFileSync(join(home, 'restart-plan.json'), JSON.stringify(typeof plan === 'function' ? plan(id) : plan));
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
  let update: { phase: string; detail: string; done?: boolean } | null = null;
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
    if (opts.inspect) {
      const token = readFileSync(join(home, 'local-token'), 'utf8').trim();
      for (let i = 0; i < 50 && update?.phase !== 'idle'; i++) {
        if (i) await sleep(50);
        update = await (await fetch(`http://127.0.0.1:${port}/api/local/update`, { headers: { 'x-selfdrive-local': token } })).json();
      }
    }
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    for (let i = 0; i < 60 && child.exitCode === null; i++) await sleep(50);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
  let hold: unknown = null;
  if (opts.inspect) {
    const s = new DatabaseSync(join(home, 'selfdrive.db'), { readOnly: true });
    const row = s.prepare('SELECT hold FROM projects WHERE id = ?').get(id) as { hold: string | null } | undefined;
    s.close();
    hold = row?.hold ? JSON.parse(row.hold) : null;
  }
  return { found, log, update, hold };
}

test('a stale restart plan does not suppress auto-resume', { timeout: 30_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'sd-boot-stale-'));
  try {
    const r = await bootWith(home, await freePort(), { at: Date.now() - 2 * 3600_000, projects: [] }, true);
    assert.ok(r.found, `a running project was not resumed because a stale restart plan existed:\n${r.log.slice(-1500)}`);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('control: no restart plan resumes the running project', { timeout: 30_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'sd-boot-none-'));
  try {
    const r = await bootWith(home, await freePort(), null, true);
    assert.ok(r.found, `control: auto-resume did not run without a plan:\n${r.log.slice(-1500)}`);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('control: autoResume off leaves the project alone', { timeout: 30_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'sd-boot-off-'));
  try {
    const r = await bootWith(home, await freePort(), { at: Date.now() - 2 * 3600_000, projects: [] }, false);
    assert.equal(r.found, false, 'control: autoResume was off but an agent was started');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

const entry = (id: string, roles: string[] = []) => ({ id, name: 'boot', wasHeld: false, roles });

test('a null record in a restart plan does not stop the other projects from resuming', { timeout: 30_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'sd-boot-nullrec-'));
  try {
    const r = await bootWith(home, await freePort(), (id) => ({ at: Date.now(), projects: [null, entry(id)] }), false, { hold: true, inspect: true });
    assert.equal(r.update?.phase, 'idle', `the update stayed in ${r.update?.phase} after a null plan record:\n${r.log.slice(-1500)}`);
    assert.equal(r.update?.done, true);
    assert.equal(r.hold, null, 'the pause the safe restart made was never lifted');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('control: a valid restart plan lifts the safe-restart pause', { timeout: 30_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'sd-boot-validplan-'));
  try {
    const r = await bootWith(home, await freePort(), (id) => ({ at: Date.now(), projects: [entry(id)] }), false, { hold: true, inspect: true });
    assert.equal(r.update?.phase, 'idle');
    assert.equal(r.update?.detail, translate('en', 'Güncelleme tamamlandı ({n} proje devam ediyor)', { n: 1 }));
    assert.equal(r.hold, null);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('control: a project that was already paused stays paused after the restart', { timeout: 30_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'sd-boot-washeld-'));
  try {
    const r = await bootWith(home, await freePort(), (id) => ({ at: Date.now(), projects: [{ ...entry(id), wasHeld: true }] }), false, { hold: true, inspect: true });
    assert.equal(r.update?.phase, 'idle');
    assert.ok(r.hold, 'a pause the user made before the restart was lifted');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('the restart done note counts only the projects that were resumed', { timeout: 30_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'sd-boot-count-'));
  try {
    const plan = (id: string) => ({ at: Date.now(), projects: [entry('project-deleted-meanwhile'), entry(id)] });
    const r = await bootWith(home, await freePort(), plan, false, { hold: true, inspect: true });
    assert.equal(r.update?.phase, 'idle');
    assert.equal(r.update?.detail, translate('en', 'Güncelleme tamamlandı ({n} proje devam ediyor)', { n: 1 }), 'a project that failed to resume was counted as resuming');
    assert.equal(r.hold, null);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('a restart plan made only of malformed records still falls back to auto-resume', { timeout: 30_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'sd-boot-allnull-'));
  try {
    const r = await bootWith(home, await freePort(), { at: Date.now(), projects: [null, 'x', { name: 'no id' }] }, true);
    assert.ok(r.found, `a plan with no usable record suppressed auto-resume:\n${r.log.slice(-1500)}`);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('control: an intentionally empty restart plan still takes precedence over auto-resume', { timeout: 30_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'sd-boot-emptyplan-'));
  try {
    const r = await bootWith(home, await freePort(), { at: Date.now(), projects: [] }, true, { inspect: true });
    assert.equal(r.found, false, 'a valid empty plan (nothing was running) let auto-resume start the project');
    assert.equal(r.update?.phase, 'idle');
    assert.equal(r.update?.done, true);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
