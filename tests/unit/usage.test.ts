import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseResetText } from '../../server/usage.ts';

const now = new Date('2026-12-04T13:00:00');
const at = (t: string) => {
  const ms = parseResetText(t, now);
  return ms ? new Date(ms).toString().slice(0, 21) : null;
};

test('a reset later today stays today', () => {
  assert.equal(at("You've hit your session limit · resets 3:45pm"), 'Fri Dec 04 2026 15:45');
});

test('a reset time already past means tomorrow', () => {
  assert.equal(at("You've hit your limit · resets 3am"), 'Sat Dec 05 2026 03:00');
  assert.equal(at('resets 11am'), 'Sat Dec 05 2026 11:00');
});

test('a weekday picks the next such day', () => {
  assert.equal(at("You've hit your weekly limit · resets Mon 12:00am"), 'Mon Dec 07 2026 00:00');
});

test('"try again at" is understood too', () => {
  assert.equal(at('try again at 9:05 AM'), 'Sat Dec 05 2026 09:05');
});

test('no time, no guess', () => {
  assert.equal(parseResetText('rate limited, please wait', now), null);
});
