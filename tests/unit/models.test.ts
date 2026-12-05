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

test('model catalog prefix matching prefers the most specific id', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'sd-models-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  process.env.SELFDRIVE_HOME = home;
  process.env.SELFDRIVE_PORT = '4391';

  writeFileSync(
    join(home, 'adapters.json'),
    JSON.stringify([
      {
        id: 'probe',
        name: 'Probe',
        terminal: { command: process.execPath }, // exists on every OS (/bin/true is not on macOS)
        models: ['vendor/model-x', 'vendor/model-x-pro', 'vendor/model-x-pro-preview'],
      },
    ]),
  );
  writeFileSync(
    join(home, 'models-dev.json'),
    JSON.stringify({
      vendor: {
        models: {
          'model-x': model('Broad X', 1000),
          'model-x-pro': model('Specific X Pro', 200_000),
        },
      },
    }),
  );

  const { modelsFor } = await import('../../server/models.ts');
  const rows = await modelsFor('probe');
  const byId = new Map(rows.map((r) => [r.id, r]));

  assert.equal(byId.get('vendor/model-x')?.name, 'Broad X', 'exact ids still win');
  assert.equal(byId.get('vendor/model-x-pro')?.name, 'Specific X Pro', 'exact ids still win');
  assert.equal(byId.get('vendor/model-x-pro-preview')?.name, 'Specific X Pro', 'longest prefix wins');
});
