import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const ORIGINAL_HOME = process.env.HOME;

test('Codex sessions fall back to rollout scanning when ~/.codex is absent', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sd-session-list-'));
  const home = join(root, 'home');
  const project = join(root, 'project');
  mkdirSync(home);
  mkdirSync(project);
  t.after(() => {
    if (ORIGINAL_HOME === undefined) delete process.env.HOME;
    else process.env.HOME = ORIGINAL_HOME;
    rmSync(root, { recursive: true, force: true });
  });
  process.env.HOME = home;

  const { codexSessions } = await import('../../server/sessionList.ts');

  // Control: a Codex folder with no state database already uses the rollout fallback.
  const codex = join(home, '.codex');
  mkdirSync(codex);
  assert.deepEqual(codexSessions(project), [], 'empty Codex folder must produce an empty fallback list');

  // The missing folder is common on machines that only use Claude; it must behave the same.
  rmSync(codex, { recursive: true, force: true });
  assert.deepEqual(codexSessions(project), [], 'absent Codex folder must produce an empty fallback list');
});
