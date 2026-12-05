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
