import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'sd-model-limits-'));
// A fresh catalog keeps modelsFor() offline and deterministic.
writeFileSync(join(home, 'models-dev.json'), '{}');
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

const db = await import('../../server/db.ts');
const { modelsFor } = await import('../../server/models.ts');

test('model limit counts use the 7- and 30-day windows, not the whole stored history', async (t) => {
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const DAY = 86400_000;
  const now = Date.now();
  db.kv.set('modelLimits', {
    'claude:opus': [now - 1000],
    'claude:sonnet': [now - 8 * DAY],
    'claude:haiku': [now - 31 * DAY],
  });

  const rows = await modelsFor('claude');
  const byId = new Map(rows.map((r) => [r.id, r]));

  assert.equal(byId.get('opus')?.limits7d, 1, 'a recent hit is in the 7-day count');
  assert.equal(byId.get('opus')?.limits30d, 1, 'control: a recent hit is in the 30-day count');
  assert.equal(byId.get('sonnet')?.limits7d, 0, 'an 8-day-old hit is outside the 7-day window');
  assert.equal(byId.get('sonnet')?.limits30d, 1, 'an 8-day-old hit is still inside the 30-day window');
  assert.equal(byId.get('haiku')?.limits7d, 0, 'a 31-day-old hit is outside the 7-day window');
  assert.equal(byId.get('haiku')?.limits30d, 0, 'a 31-day-old hit must not remain in the 30-day count');
});
