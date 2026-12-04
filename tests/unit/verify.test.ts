import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runChecks } from '../../server/verify.ts';

const cwd = mkdtempSync(join(tmpdir(), 'sd-verify-'));

test('runChecks executes a passing check with a shell available on this platform', async () => {
  const steps: number[] = [];
  const [ok] = await runChecks(cwd, ['exit 0'], (i) => steps.push(i));
  assert.deepEqual(steps, [0]);
  assert.equal(ok.code, 0);
  assert.equal(ok.ok, true);
});

test('runChecks reports a failing check with its real exit code', async () => {
  const [bad] = await runChecks(cwd, ['exit 7'], () => {});
  assert.equal(bad.code, 7);
  assert.equal(bad.ok, false);
});
