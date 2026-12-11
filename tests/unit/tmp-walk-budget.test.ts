import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const root = mkdtempSync(join(tmpdir(), 'sd-tmp-budget-'));
process.env.SELFDRIVE_HOME = join(root, 'data');
process.env.SELFDRIVE_PORT = '4391';

// Only the filesystem boundary is faked; tmpfiles.ts itself is the real module under test.
const require = createRequire(import.meta.url);
const fs = require('node:fs');
const realReaddir = fs.readdirSync;
const realLstat = fs.lstatSync;
const hugeDir = join(root, 'data', 'tmp', 'huge-walk', 'cache');
mkdirSync(hugeDir, { recursive: true });
const names = Array.from({ length: 50_000 }, (_, i) => `f${i}`);
let lstatCalls = 0;
fs.readdirSync = (p: unknown, ...rest: unknown[]) => (p === hugeDir ? names : realReaddir(p as string, ...(rest as [])));
fs.lstatSync = (p: unknown, ...rest: unknown[]) => {
  lstatCalls++;
  if (typeof p === 'string' && p.startsWith(hugeDir + '/') && p !== hugeDir) return { mtimeMs: 1000, isDirectory: () => false };
  return realLstat(p as string, ...(rest as []));
};
syncBuiltinESMExports();

const tmp = await import('../../server/tmpfiles.ts');

test('the bounded mtime walk charges every entry, files included', (t) => {
  t.after(() => {
    fs.readdirSync = realReaddir;
    fs.lstatSync = realLstat;
    syncBuiltinESMExports();
    rmSync(root, { recursive: true, force: true });
  });

  // Control: a small folder is walked in a handful of stats, before and after the fix.
  const small = join(root, 'data', 'tmp', 'small-walk', 'few');
  mkdirSync(small, { recursive: true });
  for (let i = 0; i < 3; i++) writeFileSync(join(small, `f${i}`), 'x');
  lstatCalls = 0;
  assert.equal(tmp.listTmp('small-walk').length, 1, 'fixture: small entry present');
  assert.ok(lstatCalls <= 10, `control: small folder used ${lstatCalls} lstat calls`);

  // Target: newestMtime documents a 20,000-entry budget; one folder of 50,000 files must not exceed it.
  lstatCalls = 0;
  assert.equal(tmp.listTmp('huge-walk').length, 1, 'fixture: huge entry present');
  assert.ok(lstatCalls <= 20_002, `a single folder made ${lstatCalls} lstat calls, beyond the 20,000-entry budget`);
});
