import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'sd-report-'));
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

const db = await import('../../server/db.ts');
const { buildReport } = await import('../../server/report.ts');

const repo = mkdtempSync(join(tmpdir(), 'sd-report-repo-'));
const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};
const git = (date: string, ...args: string[]) =>
  execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    env: { ...gitEnv, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  }).trim();

test('report commits respect the requested end time', async () => {
  git('2026-01-01T00:00:00Z', 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'a.txt'), 'before');
  git('2026-01-01T10:00:00Z', 'add', 'a.txt');
  git('2026-01-01T10:00:00Z', 'commit', '-q', '-m', 'before-until');
  writeFileSync(join(repo, 'b.txt'), 'after');
  git('2026-01-02T10:00:00Z', 'add', 'b.txt');
  git('2026-01-02T10:00:00Z', 'commit', '-q', '-m', 'after-until');

  const project = db.projects.create('report-test', repo, {} as any);
  const since = Date.parse('2026-01-01T00:00:00Z');
  const until = Date.parse('2026-01-01T12:00:00Z');

  const control = await buildReport(project.id, since, Date.parse('2026-01-03T00:00:00Z'));
  assert.equal(control.commits.length, 2, 'control report should include both commits');

  const target = await buildReport(project.id, since, until);
  assert.deepEqual(target.commits.map((c) => c.subject), ['before-until']);
});

test('daily reports use the local date in the stamp', () => {
  // Bounded child process: startReports keeps a recurring timer, so the probe must not
  // leave mocked timers inside the test runner. It still calls the real production path.
  const script = `
    import { mkdtempSync } from 'node:fs';
    import { tmpdir } from 'node:os';
    import { join } from 'node:path';
    import { mock } from 'node:test';
    process.env.SELFDRIVE_HOME = mkdtempSync(join(tmpdir(), 'sd-report-stamp-'));
    process.env.SELFDRIVE_PORT = '4399';
    mock.timers.enable({ apis: ['Date', 'setTimeout'], now: new Date('2026-12-04T18:01:00Z') });
    try {
      if (new Date().getDate() !== 5) throw new Error('harness: UTC+14 control failed');
      const db = await import(process.env.SD_DB_URL);
      const report = await import(process.env.SD_REPORT_URL);
      db.globalSettings.set({
        caffeinate: 'running', caffeinateDisplay: false, autoResume: false,
        language: 'English', uiLanguage: 'en',
        watchdog: { enabled: false, toolWarnMin: 20, toolAlertMin: 45, autoKillMin: 90, memoryPause: false },
        report: { enabled: true, time: '08:00' },
      });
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
      const p = db.projects.create('local-stamp', process.env.SELFDRIVE_HOME, settings);
      const t = db.tasks.create(p.id, { title: 'P01 — finished', status: 'done' }, 'system');
      db.history.add(p.id, t.id, t.title, 'status', 'system', 'todo', 'done', null);
      report.startReports();
      mock.timers.tick(15_000);
      for (let i = 0; i < 100; i++) await new Promise((r) => setImmediate(r));
      const stored = report.storedReports(p.id);
      if (stored.length !== 1) throw new Error('harness: expected one daily report, got ' + stored.length);
      if (stored[0].id !== '2026-12-05') throw new Error('FAIL: daily report stamp ' + stored[0].id + ', expected local date 2026-12-05');
      console.log('PASS: daily report stamp is the local date 2026-12-05');
    } catch (e) {
      console.error(e.message);
      process.exit(1);
    } finally {
      mock.timers.reset();
    }
    process.exit(0);
  `;
  const out = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      TZ: 'Pacific/Kiritimati',
      SD_DB_URL: new URL('../../server/db.ts', import.meta.url).href,
      SD_REPORT_URL: new URL('../../server/report.ts', import.meta.url).href,
    },
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.match(out, /PASS: daily report stamp is the local date 2026-12-05/);
});

test('history events after an on-demand report end do not evict earlier events', async () => {
  const realNow = Date.now;
  const t0 = Date.parse('2026-01-03T00:00:00Z');
  const add = (projectId: string, ts: number) => {
    Date.now = () => ts;
    try {
      db.history.add(projectId, 1, 'P01 — history window', 'status', 'system', 'todo', 'done', null);
    } finally {
      Date.now = realNow;
    }
  };
  try {
    const control = db.projects.create('history-window-control', repo, {} as any);
    add(control.id, t0 + 1000);
    for (let i = 0; i < 100; i++) add(control.id, t0 + 2000 + i);
    const controlReport = await buildReport(control.id, t0, t0 + 1500);
    assert.equal(controlReport.moved, 1, 'control: one in-window event');

    const target = db.projects.create('history-window-target', repo, {} as any);
    add(target.id, t0 + 1000);
    for (let i = 0; i < 5000; i++) add(target.id, t0 + 2000 + i);
    const targetReport = await buildReport(target.id, t0, t0 + 1500);
    assert.equal(targetReport.moved, 1, 'in-window event must survive later events filling the query limit');
  } finally {
    Date.now = realNow;
  }
});

test('a non-numeric history task filter returns no rows instead of crashing', () => {
  const project = db.projects.create('history-task-filter', repo, {} as any);
  db.history.add(project.id, 1, 'P01 — filter probe', 'status', 'system', 'todo', 'done', null);

  const numeric = db.history.since(project.id, 0, 100, 1);
  assert.equal(numeric.length, 1, 'valid numeric filter still matches');

  assert.deepEqual(db.history.since(project.id, 0, 100, Number('abc')), []);
});
