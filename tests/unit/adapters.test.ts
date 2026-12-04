import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// The adapter registry reads this file from SELFDRIVE_HOME, so this test owns its data folder.
const home = mkdtempSync(join(tmpdir(), 'sd-adapters-'));
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

const { ADAPTERS_FILE } = await import('../../server/config.ts');
const { adapters } = await import('../../server/adapters/registry.ts');

test('a wrong-shape adapters.json is ignored without breaking built-in adapters', () => {
  writeFileSync(ADAPTERS_FILE, JSON.stringify([{ id: 'proof', terminal: { command: '/bin/sh' } }]));
  const control = adapters();
  assert.ok(control.length >= 4, 'control: built-ins plus custom adapter should load');
  assert.ok(control.some((a) => a.id === 'proof'), 'control: custom adapter should be present');

  writeFileSync(ADAPTERS_FILE, JSON.stringify({ id: 'proof', terminal: { command: '/bin/sh' } }));
  const after = adapters();
  assert.ok(after.length >= 3, 'built-in adapters should still load');
  assert.equal(after.some((a) => a.id === 'proof'), false, 'object config must not add an adapter');
});
