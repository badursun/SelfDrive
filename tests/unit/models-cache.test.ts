import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const DAY = 86400_000;
const catalogWith = (name: string) => ({
  vendor: {
    models: {
      'model-x': {
        name,
        limit: { context: 1000, output: 100 },
        reasoning: false,
        cost: { input: 1, output: 0.5, cache_read: 0 },
        release_date: '2026-01-01',
      },
    },
  },
});

test('a failed model-catalog refresh does not start a new cache lifetime', async (t) => {
  const realFetch = globalThis.fetch;
  const realNow = Date.now;
  const originalHome = process.env.SELFDRIVE_HOME;
  const originalPort = process.env.SELFDRIVE_PORT;
  const root = mkdtempSync(join(tmpdir(), 'sd-model-cache-'));
  const home = join(root, 'home');

  t.after(() => {
    globalThis.fetch = realFetch;
    Date.now = realNow;
    if (originalHome === undefined) delete process.env.SELFDRIVE_HOME;
    else process.env.SELFDRIVE_HOME = originalHome;
    if (originalPort === undefined) delete process.env.SELFDRIVE_PORT;
    else process.env.SELFDRIVE_PORT = originalPort;
    rmSync(root, { recursive: true, force: true });
  });

  mkdirSync(home, { recursive: true });
  process.env.SELFDRIVE_HOME = home;
  process.env.SELFDRIVE_PORT = '4391';

  let now = 1_800_000_000_000;
  Date.now = () => now;

  let fetchCalls = 0;
  let offline = true;
  let nextCatalog = catalogWith('Fresh X');
  const mockFetch: typeof fetch = async () => {
    fetchCalls++;
    if (offline) throw new Error('registry offline');
    return new Response(JSON.stringify(nextCatalog), { status: 200 });
  };
  globalThis.fetch = mockFetch;

  writeFileSync(
    join(home, 'adapters.json'),
    JSON.stringify([
      {
        id: 'probe',
        name: 'Probe',
        terminal: { command: process.execPath },
        models: ['vendor/model-x'],
      },
    ]),
  );
  const catalogFile = join(home, 'models-dev.json');
  writeFileSync(catalogFile, JSON.stringify(catalogWith('Stale X')));
  const staleSeconds = Math.floor((now - 2 * DAY) / 1000);
  utimesSync(catalogFile, staleSeconds, staleSeconds);

  const { modelsFor } = await import('../../server/models.ts');

  const first = await modelsFor('probe');
  assert.equal(first[0]?.name, 'Stale X', 'control: stale facts remain usable while the registry is offline');
  assert.equal(fetchCalls, 1, 'control: a stale catalog triggers one refresh attempt');

  now += 60 * 60_000;
  offline = false;
  const freshAt = now;
  const second = await modelsFor('probe');
  assert.equal(fetchCalls, 2, 'FAIL: a failed refresh started a new 24-hour cache lifetime');
  assert.equal(second[0]?.name, 'Fresh X', 'FAIL: stale facts were served after the registry recovered');

  now += 60 * 60_000;
  offline = true;
  const third = await modelsFor('probe');
  assert.equal(fetchCalls, 2, 'control: a successful fresh catalog is cached for the day');
  assert.equal(third[0]?.name, 'Fresh X', 'control: cached fresh facts are reused');

  now = freshAt + DAY + 1_000;
  offline = false;
  nextCatalog = catalogWith('Newer X');
  const fourth = await modelsFor('probe');
  assert.equal(fetchCalls, 3, 'boundary: the catalog refreshes again after the TTL expires');
  assert.equal(fourth[0]?.name, 'Newer X', 'boundary: the expired cache is replaced with the latest facts');
});
