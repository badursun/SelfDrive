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
      // the report runs real child processes (git): wait on real time, not a fixed number of loop turns
      const t0 = performance.now();
      while (!report.storedReports(p.id).length && performance.now() - t0 < 10_000) await new Promise((r) => setImmediate(r));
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

test('a report acknowledged while the daily report waits on Git stays seen', () => {
  // Child process: startReports keeps a recurring timer. The wall clock is frozen (mocked Date, TZ=UTC) and the
  // scheduler's Git await is gated by a fake `git` on PATH: its first call announces itself on one FIFO and blocks on
  // another, so markSeen() deterministically lands between the stored-list read and the write.
  const script = `
    import { execFileSync } from 'node:child_process';
    import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
    import { readFile, writeFile } from 'node:fs/promises';
    import { tmpdir } from 'node:os';
    import { join } from 'node:path';
    import { mock } from 'node:test';
    const root = mkdtempSync(join(tmpdir(), 'sd-report-seen-'));
    try {
      process.env.SELFDRIVE_HOME = join(root, 'home');
      process.env.SELFDRIVE_PORT = '4399';
      mkdirSync(process.env.SELFDRIVE_HOME);
      mkdirSync(join(root, 'bin'));
      const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
      execFileSync('mkfifo', [join(root, 'started'), join(root, 'release')]);
      writeFileSync(join(root, 'bin', 'git'), '#!/bin/sh\\nif [ ! -e "' + root + '/used" ]; then : > "' + root + '/used"; echo started > "' + root + '/started"; cat "' + root + '/release" > /dev/null; fi\\nexec "' + realGit + '" "$@"\\n');
      chmodSync(join(root, 'bin', 'git'), 0o755);
      process.env.PATH = join(root, 'bin') + ':' + process.env.PATH;
      mock.timers.enable({ apis: ['Date', 'setTimeout'], now: new Date('2026-12-05T10:00:00Z') });
      const db = await import(process.env.SD_DB_URL);
      const report = await import(process.env.SD_REPORT_URL);
      const { bus } = await import(process.env.SD_BUS_URL);
      db.globalSettings.set({ ...db.globalSettings.get(), report: { enabled: true, time: '08:00' } });
      const p = db.projects.create('seen-race', root, {});
      const t = db.tasks.create(p.id, { title: 'P01 — finished', status: 'done' }, 'system');
      db.history.add(p.id, t.id, t.title, 'status', 'system', 'todo', 'done', null);
      const until = Date.now() - 3600_000;
      const old = (id, u, seen) => ({ id, at: u, seen, report: { projectId: p.id, since: u - 1, until: u, done: [] } });
      db.kv.set('reports:' + p.id, [old('2026-12-04', until, false), old('2026-12-03', until - 1000, true)]);
      report.startReports();
      mock.timers.tick(15_000);
      await readFile(join(root, 'started'));
      report.markSeen(p.id, '2026-12-04');
      const published = new Promise((resolve) => bus.on('message', (m) => m.type === 'report' && m.projectId === p.id && resolve()));
      await writeFile(join(root, 'release'), 'go\\n');
      await published;
      const list = report.storedReports(p.id);
      const seen = Object.fromEntries(list.map((r) => [r.id, r.seen]));
      if (list.length !== 3 || seen['2026-12-05'] !== false || seen['2026-12-03'] !== true) throw new Error('harness: ' + JSON.stringify(seen));
      if (seen['2026-12-04'] !== true) throw new Error('FAIL: acknowledgement made during the Git await was lost ' + JSON.stringify(seen));
      console.log('PASS: acknowledgement kept ' + JSON.stringify(seen));
    } catch (e) {
      console.error(e.message);
      process.exit(1);
    } finally {
      mock.timers.reset();
      rmSync(root, { recursive: true, force: true });
    }
    process.exit(0);
  `;
  const out = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      TZ: 'UTC',
      SD_DB_URL: new URL('../../server/db.ts', import.meta.url).href,
      SD_REPORT_URL: new URL('../../server/report.ts', import.meta.url).href,
      SD_BUS_URL: new URL('../../server/bus.ts', import.meta.url).href,
    },
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.match(out, /PASS: acknowledgement kept/);
});

test('a commit on the boundary second belongs to only one of two consecutive reports', async () => {
  // Daily reports chain: the next one starts at the previous `until`. The window is (since, until], like history.
  const dir = mkdtempSync(join(tmpdir(), 'sd-report-boundary-'));
  const at = (sec: number) => `@${sec} +0000`;
  const commit = (msg: string, sec: number) => {
    writeFileSync(join(dir, 'f.txt'), msg);
    execFileSync('git', ['-C', dir, 'add', 'f.txt'], { env: { ...gitEnv, GIT_AUTHOR_DATE: at(sec), GIT_COMMITTER_DATE: at(sec) } });
    execFileSync('git', ['-C', dir, 'commit', '-q', '-m', msg], { env: { ...gitEnv, GIT_AUTHOR_DATE: at(sec), GIT_COMMITTER_DATE: at(sec) } });
  };
  execFileSync('git', ['-C', dir, 'init', '-q', '-b', 'main']);
  const S = Date.parse('2026-02-01T00:00:00Z') / 1000;
  commit('inside', S - 500);
  commit('boundary', S);
  commit('after', S + 500);
  const project = db.projects.create('report-boundary', dir, {} as any);

  for (const until of [S * 1000, S * 1000 + 500]) {
    const first = await buildReport(project.id, (S - 1000) * 1000, until);
    const second = await buildReport(project.id, until, (S + 1000) * 1000);
    assert.deepEqual(first.commits.map((c) => c.subject), ['boundary', 'inside'], `first report up to ${until}`);
    assert.deepEqual(second.commits.map((c) => c.subject), ['after'], `second report from ${until}`);
    assert.deepEqual([first.diff?.files, second.diff?.files], [2, 1], 'diff stats use the same bounds as the commit list');
  }
});

test('historical report incidents survive more than 2000 newer events', async () => {
  const realNow = Date.now;
  const at = (ts: number, f: () => void) => {
    Date.now = () => ts;
    try {
      f();
    } finally {
      Date.now = realNow;
    }
  };
  const since = Date.parse('2026-03-01T00:00:00Z');
  const until = since + 60_000;
  const project = db.projects.create('report-incident-window', repo, {} as any);
  const other = db.projects.create('report-incident-other', repo, {} as any);
  at(since, () => db.events.add(project.id, 'error', 'at since (excluded)'));
  at(since + 1, () => db.events.add(project.id, 'error', 'first in window'));
  at(since + 2, () => db.events.add(project.id, 'status', 'not an incident type'));
  at(since + 3, () => db.events.add(project.id, 'project', 'project resumed'));
  at(since + 4, () => db.events.add(other.id, 'error', 'other project'));
  for (let i = 0; i < 44; i++) at(since + 10 + i, () => db.events.add(project.id, 'watchdog', `incident ${i}`));
  at(until, () => db.events.add(project.id, 'error', 'at until'));
  at(until + 1, () => db.events.add(project.id, 'error', 'after until (excluded)'));
  // Newer rows, incident types included, that used to fill the 2000-row candidate list.
  for (let i = 0; i < 2100; i++) at(until + 1000 + i, () => db.events.add(project.id, i % 2 ? 'status' : 'error', `newer ${i}`));

  const r = await buildReport(project.id, since, until);
  // 46 qualifying incidents (first, 44 watchdog, at until); the report keeps the latest 40 in chronological order.
  const expected = [...Array.from({ length: 44 }, (_, i) => `incident ${i}`), 'at until'].slice(-40);
  assert.deepEqual(r.incidents.map((e) => e.text), expected);
  assert.deepEqual(r.incidents.map((e) => e.ts), [...r.incidents.map((e) => e.ts)].sort((a, b) => a - b));

  const narrow = await buildReport(project.id, since, since + 5);
  assert.deepEqual(narrow.incidents.map((e) => e.text), ['first in window'], 'endpoints, other types, silent lines and other projects stay out');
  assert.equal(db.events.list(project.id).length, 200, 'the general event feed keeps its default size');
});

/** History with commits on both window ends and an in-window commit behind 8 older-dated (skewed) descendants. */
function skewedRepo(name: string) {
  const dir = mkdtempSync(join(tmpdir(), `sd-report-${name}-`));
  const B = Date.parse('2026-04-01T00:00:00Z') / 1000;
  const commit = (msg: string, sec: number) => {
    const env = { ...gitEnv, GIT_AUTHOR_DATE: `@${sec} +0000`, GIT_COMMITTER_DATE: `@${sec} +0000` };
    writeFileSync(join(dir, `${msg}.txt`), `${msg}\n`);
    execFileSync('git', ['-C', dir, 'add', `${msg}.txt`], { env });
    execFileSync('git', ['-C', dir, 'commit', '-q', '-m', msg], { env });
  };
  execFileSync('git', ['-C', dir, 'init', '-q', '-b', 'main']);
  commit('at-since', B + 4000);
  commit('in-old', B + 5000);
  for (let i = 1; i <= 8; i++) commit(`skew${i}`, B + 100);
  commit('in-new', B + 6000);
  commit('at-until', B + 7000);
  commit('after', B + 7001);
  return { dir, since: (B + 4000) * 1000, until: (B + 7000) * 1000 };
}

test('report keeps in-window commits behind older-dated history, with matching stats', async () => {
  const { dir, since, until } = skewedRepo('skew');
  const project = db.projects.create('report-skew', dir, {} as any);
  const r = await buildReport(project.id, since, until);
  let filter = true; // Git < 2.37 has no --since-as-filter: the report keeps the previous (stopping) walk there.
  try {
    execFileSync('git', ['-C', dir, 'log', '-n', '0', '--since-as-filter=@1'], { stdio: 'ignore' });
  } catch {
    filter = false;
  }
  if (filter) {
    assert.deepEqual(r.commits.map((c) => c.subject), ['at-until', 'in-new', 'in-old']);
    assert.deepEqual(r.diff, { files: 3, insertions: 3, deletions: 0 }, 'stats cover exactly the listed commits');
  } else {
    assert.deepEqual(r.commits.map((c) => c.subject), ['at-until', 'in-new']);
    assert.deepEqual(r.diff, { files: 2, insertions: 2, deletions: 0 });
  }
});

/** Run buildReport in a fresh process whose `git` is a shell wrapper (old Git without --since-as-filter, or a stalled walk). */
function reportWithFakeGit(mode: 'old' | 'stall' | 'broken', dir: string, since: number, until: number) {
  const script = `
    import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
    import { execFileSync } from 'node:child_process';
    import { tmpdir } from 'node:os';
    import { join } from 'node:path';
    const root = mkdtempSync(join(tmpdir(), 'sd-report-fakegit-'));
    try {
      process.env.SELFDRIVE_HOME = join(root, 'home');
      process.env.SELFDRIVE_PORT = '4399';
      mkdirSync(process.env.SELFDRIVE_HOME);
      mkdirSync(join(root, 'bin'));
      const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
      // old: reject the option exactly like Git does for any unknown revision option (exit 128, see git log --bogus).
      // stall: the --since-as-filter stats walk never finishes, so only the 10 s execFile timeout ends it.
      // broken: the --since-as-filter stats call dies of its own SIGTERM — a failure, not a timeout.
      const rule = process.env.SD_MODE === 'old'
        ? 'for a in "$@"; do case "$a" in --since-as-filter*) echo "fatal: unrecognized argument: $a" >&2; exit 128;; esac; done'
        : 'f=0; s=0; for a in "$@"; do case "$a" in --since-as-filter*) f=1;; --shortstat) s=1;; esac; done; [ "$f$s" = 11 ] && ' +
          (process.env.SD_MODE === 'stall' ? 'exec sleep 60' : 'kill -TERM $$');
      writeFileSync(join(root, 'bin', 'git'), '#!/bin/sh\\n' + rule + '\\nexec "' + realGit + '" "$@"\\n');
      chmodSync(join(root, 'bin', 'git'), 0o755);
      process.env.PATH = join(root, 'bin') + ':' + process.env.PATH;
      const db = await import(process.env.SD_DB_URL);
      const { buildReport } = await import(process.env.SD_REPORT_URL);
      const p = db.projects.create('fake-git', process.env.SD_REPO, {});
      const r = await buildReport(p.id, Number(process.env.SD_SINCE), Number(process.env.SD_UNTIL));
      console.log('RESULT ' + JSON.stringify({ commits: r.commits.map((c) => c.subject), diff: r.diff }));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    process.exit(0);
  `;
  const out = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      SD_MODE: mode,
      SD_REPO: dir,
      SD_SINCE: String(since),
      SD_UNTIL: String(until),
      SD_DB_URL: new URL('../../server/db.ts', import.meta.url).href,
      SD_REPORT_URL: new URL('../../server/report.ts', import.meta.url).href,
    },
    encoding: 'utf8',
    timeout: 60_000,
  });
  return JSON.parse(out.match(/^RESULT (.*)$/m)![1]) as { commits: string[]; diff: unknown };
}

test('report falls back to the previous walk on Git without --since-as-filter', () => {
  const { dir, since, until } = skewedRepo('oldgit');
  // Same result as before this feature: --since stops at the skewed commits, but the report still has its commits.
  assert.deepEqual(reportWithFakeGit('old', dir, since, until), { commits: ['at-until', 'in-new'], diff: { files: 2, insertions: 2, deletions: 0 } });
});

test('report retries the whole Git query with the previous walk when the full walk times out', () => {
  const { dir, since, until } = skewedRepo('stall');
  // List and stats both come from one strategy: never the full-walk list with stopped-walk stats.
  assert.deepEqual(reportWithFakeGit('stall', dir, since, until), { commits: ['at-until', 'in-new'], diff: { files: 2, insertions: 2, deletions: 0 } });
});

test('a Git failure that is not a timeout is not retried with the other walk', () => {
  const { dir, since, until } = skewedRepo('broken');
  assert.deepEqual(reportWithFakeGit('broken', dir, since, until), { commits: [], diff: null });
});

test('a task rejected twice in the window appears once, with its newest rejection', async (t) => {
  // A deterministic clock: the report reads evidence timestamps, and the two rejections must be distinct.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-02-01T10:00:00Z') });
  const dir = mkdtempSync(join(tmpdir(), 'sd-report-rejected-'));
  execFileSync('git', ['init', '-q', dir]);
  const project = db.projects.create('report-rejected', dir, {} as any);
  const reworked = db.tasks.create(project.id, { title: 'reworked twice' }, 'user');
  const other = db.tasks.create(project.id, { title: 'rejected once' }, 'user');
  const accepted = db.tasks.create(project.id, { title: 'accepted' }, 'user');
  const verdict = (taskId: number, v: string, summary: string) =>
    db.evidence.add(project.id, { taskId, kind: 'verdict', by: 'manager', data: { verdict: v, summary } });

  verdict(reworked.id, 'fail', 'first rejection');
  t.mock.timers.setTime(Date.parse('2026-02-01T11:00:00Z'));
  verdict(reworked.id, 'fail', 'second rejection');
  verdict(other.id, 'needs_evidence', 'one rejection');
  verdict(accepted.id, 'pass', 'accepted');

  const report = await buildReport(project.id, Date.parse('2026-02-01T00:00:00Z'), Date.parse('2026-02-01T12:00:00Z'));
  t.mock.timers.reset();

  assert.equal(report.rejected.filter((r) => r.id === reworked.id).length, 1, 'one row per task, like the done list');
  assert.equal(report.rejected.find((r) => r.id === reworked.id)!.summary, 'second rejection', 'the newest rejection is shown');
  assert.ok(report.rejected.some((r) => r.id === other.id), 'control: a once-rejected task still appears');
  assert.ok(!report.rejected.some((r) => r.id === accepted.id), 'control: a pass is not a rejection');
});

test('an idle project is checked once per day, not rebuilt every minute', () => {
  // A bounded child process: startReports keeps a recurring timer, and the daily check runs once per
  // project in the database — a fresh home keeps the measurement to the one idle project under test.
  const script = `
    import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
    import { tmpdir } from 'node:os';
    import { join } from 'node:path';
    import { mock } from 'node:test';
    const home = mkdtempSync(join(tmpdir(), 'sd-report-idle-'));
    process.env.SELFDRIVE_HOME = home;
    process.env.SELFDRIVE_PORT = '4399';
    const bin = join(home, 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'git'), '#!/bin/sh\\nexit 1\\n');
    chmodSync(join(bin, 'git'), 0o755);
    process.env.PATH = bin + ':' + (process.env.PATH || '');
    const realTimeout = setTimeout;
    const sleep = (ms) => new Promise((r) => realTimeout(r, ms));
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const db = await import(process.env.SD_DB_URL);
      const report = await import(process.env.SD_REPORT_URL);
      db.globalSettings.set({ ...db.globalSettings.get(), report: { enabled: true, time: '00:00' } });
      const p = db.projects.create('idle', mkdtempSync(join(tmpdir(), 'sd-report-idle-project-')), {});
      const realList = db.projects.list;
      const realSince = db.history.since;
      let dailyRuns = 0;
      let builds = 0;
      db.projects.list = () => { dailyRuns++; return realList(); };
      db.history.since = (...a) => { builds++; return realSince(...a); };
      report.startReports();
      mock.timers.tick(15000);
      const t0 = Date.now();
      while (builds === 0 && Date.now() - t0 < 5000) await sleep(20);
      if (builds !== 1) throw new Error('setup: expected one build, got ' + builds);
      if (report.storedReports(p.id).length) throw new Error('setup: an idle project must store no report');
      for (let i = 0; i < 100 && dailyRuns < 2; i++) { mock.timers.tick(60000); await sleep(25); }
      if (dailyRuns < 2) throw new Error('setup: the second daily check did not run');
      if (builds !== 1) throw new Error('FAIL: an idle project was rebuilt on the next daily tick (' + builds + ' builds)');
      console.log('PASS: idle project checked once');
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
      SD_DB_URL: new URL('../../server/db.ts', import.meta.url).href,
      SD_REPORT_URL: new URL('../../server/report.ts', import.meta.url).href,
    },
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.match(out, /PASS: idle project checked once/);
});
