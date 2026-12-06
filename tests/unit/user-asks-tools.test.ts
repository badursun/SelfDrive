import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.SELFDRIVE_HOME = mkdtempSync(join(tmpdir(), 'sd-asks-tools-'));
const { toolsFor } = await import('../../server/mcp.ts');
const names = (r: 'manager' | 'developer' | 'auditor') => toolsFor(r).map((t) => t.name);

test("only the manager writes to the user's question list; the others ask the manager", () => {
  assert.ok(names('manager').includes('request_user'), 'control: the manager keeps request_user');
  assert.ok(names('manager').includes('withdraw_user_request'));
  for (const r of ['developer', 'auditor'] as const) {
    assert.ok(!names(r).includes('request_user'), `${r} must not reach the user's list directly`);
    assert.ok(!names(r).includes('withdraw_user_request'));
    assert.ok(names(r).includes('ask_manager'), `${r} must be able to ask the manager instead`);
  }
});
