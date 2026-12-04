import assert from 'node:assert/strict';
import { test } from 'node:test';
import { phaseOf, phaseStatus, reworkCount } from '../../server/phases.ts';
import type { Task, TaskStatus } from '../../server/types.ts';

let id = 0;
const task = (title: string, status: TaskStatus): Task =>
  ({ id: ++id, projectId: 'p', title, description: '', status, priority: 'normal', sort: id, createdBy: 'manager', createdAt: 0, updatedAt: 0, comments: 0 }) as Task;

test('phase comes from the title prefix', () => {
  assert.equal(phaseOf('P03 — Auth Admin Bootstrap'), 'P03');
  assert.equal(phaseOf('P03-T35 — Session Revocation'), 'P03');
  assert.equal(phaseOf('p12 lower case'), 'P12');
  assert.equal(phaseOf('Fix the login page'), null);
});

test('current phase is the first unfinished one; next is the first later one with backlog', () => {
  const s = phaseStatus([
    task('P01 — a', 'done'),
    task('P02 — b', 'done'),
    task('P02 — c', 'blocked'),
    task('P03 — d', 'backlog'),
    task('P10 — e', 'backlog'),
  ]);
  assert.equal(s.current?.phase, 'P02');
  assert.equal(s.current?.blocked, 1);
  assert.equal(s.next?.phase, 'P03');
  assert.deepEqual(
    s.phases.map((p) => p.phase),
    ['P01', 'P02', 'P03', 'P10'],
    'numeric order, not string order',
  );
});

test('everything done: no current phase', () => {
  assert.equal(phaseStatus([task('P01 — a', 'done')]).current, null);
});

test('rework counts rejections only', () => {
  assert.equal(reworkCount([{ verdict: 'fail' }, { verdict: 'needs_evidence' }, { verdict: 'pass' }]), 2);
});
