import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// The guard runs on the main thread for every event, so it must refuse anything that backtracks
// catastrophically — at any nesting depth, not only the shapes one [^)]* can see.
const home = mkdtempSync(join(tmpdir(), 'sd-trigger-match-'));
process.env.SELFDRIVE_HOME = home;
const { validateTriggerMatch } = await import('../../server/mcp.ts');

const accepts = (p: string) => {
  try {
    validateTriggerMatch(p);
    return true;
  } catch {
    return false;
  }
};

test('repetition nested inside a repeated group is refused', () => {
  // ((a+))+ costs the same as (a+)+ (measured ~0.8 s on 26 chars), which the guard already refuses.
  for (const p of ['((a+))+', '((a)+)+', '((\\w+)\\s?)+', '((a+)){2,}', '((a+)b)+', '((ab)+)*'])
    assert.equal(accepts(p), false, `${p} must be refused: it repeats an ambiguous group`);
});

test('the shapes the guard already refused stay refused', () => {
  for (const p of ['(a+)+', '(a*)*', '(a|aa)+', '(a+){2,}']) assert.equal(accepts(p), false, `${p} must be refused`);
});

test('plain and bounded patterns stay usable', () => {
  // A quantifier on a group with no repetition inside is fine, and a bounded quantifier never explodes.
  for (const p of ['^developer', 'a+b', '\\d+ min', '(abc){2,3}', '(a|b)c', '(a+)(b+)', '\\d{1,2}', 'resets in \\d{1,2} min', '[a+]+', '\\(a\\+\\)\\+'])
    assert.equal(accepts(p), true, `${p} must stay usable`);
});

test.after(() => rmSync(home, { recursive: true, force: true }));
