import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const model = (name: string, context: number) => ({
  name,
  limit: { context, output: 100 },
  reasoning: false,
  cost: { input: context / 1000, output: context / 2000, cache_read: 0 },
  release_date: '2026-01-01',
});

test('a catalog sibling that merely extends the requested id is not used for it', async (t) => {
  // The reverse prefix match (catalog key starts with the requested id) used to match sibling
  // models, and longest-wins then picked the sibling: requested model-x-mini got model-x-mini-long-context's
  // context window and price. Real catalogs are full of such pairs (gpt-5.4 / gpt-5.4-nano).
  const home = mkdtempSync(join(tmpdir(), 'sd-models-sibling-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  process.env.SELFDRIVE_HOME = home;
  process.env.SELFDRIVE_PORT = '4391';
  const catalog = join(home, 'models-dev.json');
  const adapters = join(home, 'adapters.json');

  writeFileSync(
    adapters,
    JSON.stringify([{ id: 'sibling-probe', name: 'Sibling', terminal: { command: process.execPath }, models: ['vendor/model-x-mini', 'vendor/model-x-pro-preview'] }]),
  );
  writeFileSync(
    catalog,
    JSON.stringify({
      vendor: {
        models: {
          'model-x': model('Model X', 100_000),
          'model-x-mini-long-context': model('Model X Mini Long Context', 900_000),
          'model-x-pro': model('Model X Pro', 500_000),
        },
      },
    }),
  );

  const { modelsFor } = await import('../../server/models.ts');
  const rows = await modelsFor('sibling-probe');
  const byId = new Map(rows.map((r) => [r.id, r]));

  assert.equal(byId.get('vendor/model-x-pro-preview')?.name, 'Model X Pro', 'control: an id that extends a key still matches it');
  assert.equal(byId.get('vendor/model-x-mini')?.name, 'Model X', 'only keys that are prefixes of the id describe it');
  assert.equal(byId.get('vendor/model-x-mini')?.context, 100_000, 'the sibling\'s context window must not leak in');
});
