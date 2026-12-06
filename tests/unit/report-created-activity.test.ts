import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// startReports keeps a recurring timer, so the real daily path runs in a bounded child process.
// It still calls the production db/report modules; only the clock, timers and homes are controlled.
const CHILD = `
  import assert from 'node:assert/strict';
  import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
  import { tmpdir } from 'node:os';
  import { join } from 'node:path';
  import { mock } from 'node:test';

  const root = mkdtempSync(join(tmpdir(), 'sd-report-created-'));
  const home = join(root, 'data');
  mkdirSync(home, { recursive: true });
  process.env.SELFDRIVE_HOME = home;
  process.env.SELFDRIVE_PORT = '4391';
  process.env.TZ = 'UTC';

  const fixedNow = Date.parse('2026-12-04T12:00:00Z');
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: fixedNow });

  const settings = {
    heartbeatMin: 0, autopilot: false, fullAuto: false, maxAutoWakes: 0,
    agents: {
      manager: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
      developer: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
      auditor: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
    },
    instructions: { manager: '', developer: '', auditor: '' },
    auditor: false, doneChecks: [], skills: [], wipLimit: 1, phaseAdvance: 'ask',
  };

  let failure = null;
  try {
    const db = await import(process.env.SD_DB_URL);
    const report = await import(process.env.SD_REPORT_URL);
    db.globalSettings.set({
      caffeinate: 'off', caffeinateDisplay: false, autoResume: false,
      language: 'English', uiLanguage: 'en',
      watchdog: { enabled: false, toolWarnMin: 20, toolAlertMin: 45, autoKillMin: 90, memoryPause: false },
      report: { enabled: true, time: '08:00' },
    });

    const created = db.projects.create('created-only', join(root, 'created'), settings);
    db.tasks.create(created.id, { title: 'P01 — created but not moved' }, 'user');

    const moved = db.projects.create('status-move', join(root, 'moved'), settings);
    const task = db.tasks.create(moved.id, { title: 'P01 — moved' }, 'user');
    db.history.add(moved.id, task.id, task.title, 'status', 'system', 'todo', 'in_progress', null);

    const idle = db.projects.create('idle', join(root, 'idle'), settings);

    report.startReports();
    mock.timers.tick(15_000);

    const deadline = performance.now() + 15_000;
    while (
      (!report.storedReports(created.id).length || !report.storedReports(moved.id).length ||
        db.kv.get('reportChecked:' + idle.id) !== '2026-12-04 08:00') &&
      performance.now() < deadline
    )
      await new Promise((resolve) => setImmediate(resolve));

    const movedReports = report.storedReports(moved.id);
    assert.equal(movedReports.length, 1, 'control: a status move produces a daily report');
    assert.equal(movedReports[0].report.moved, 1, 'control: the status move is in the report');

    const createdReports = report.storedReports(created.id);
    assert.equal(
      createdReports.length,
      1,
      'FAIL: a project whose only activity was task creation got no daily report',
    );
    assert.equal(createdReports[0].report.created, 1, 'the created task is the report activity');

    assert.equal(report.storedReports(idle.id).length, 0, 'control: an idle project still produces no report');
    assert.equal(db.kv.get('reportChecked:' + idle.id), '2026-12-04 08:00', 'control: an idle project is checked for the day');
    console.log('PASS: task creation counts as activity for the daily report, while idle projects stay quiet');
  } catch (e) {
    failure = e;
    console.error(e instanceof Error ? e.message : String(e));
  } finally {
    mock.timers.reset();
    rmSync(root, { recursive: true, force: true });
  }
  if (failure) process.exit(1);
  process.exit(0);
`;

test('task creation counts as activity for the daily report', () => {
  const root = mkdtempSync(join(tmpdir(), 'sd-report-created-parent-'));
  try {
    const out = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', CHILD], {
      cwd: process.cwd(),
      encoding: 'utf8',
      timeout: 30_000,
      env: {
        ...process.env,
        SD_DB_URL: new URL('../../server/db.ts', import.meta.url).href,
        SD_REPORT_URL: new URL('../../server/report.ts', import.meta.url).href,
      },
    });
    assert.match(out, /PASS: task creation counts as activity for the daily report, while idle projects stay quiet/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
