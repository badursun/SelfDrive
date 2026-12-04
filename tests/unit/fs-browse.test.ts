import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { listDir, makeDir, peek } from '../../server/fsBrowse.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-fx-'));
mkdirSync(join(root, 'app', '.git'), { recursive: true });
writeFileSync(join(root, 'app', 'package.json'), '{}');
writeFileSync(join(root, 'app', 'README.md'), '# App\nhello');
writeFileSync(join(root, 'notes.txt'), 'x');
mkdirSync(join(root, '.hidden'));

test('folders first with git and stack hints; files carry a size; hidden only on request', () => {
  const r = listDir(root, { hidden: false, projects: new Map([[join(root, 'app'), 'App']]) });
  assert.deepEqual(r.entries.map((e) => e.name), ['app', 'notes.txt']);
  const app = r.entries[0];
  assert.equal(app.dir, true);
  assert.equal(app.git, true);
  assert.deepEqual(app.markers, ['Node']);
  assert.equal(app.project, 'App');
  assert.equal(r.entries[1].size, 1);
  assert.ok(listDir(root, { hidden: true, projects: new Map() }).entries.some((e) => e.name === '.hidden'));
});

test('a path that is not there falls back to the nearest existing parent, with a note', () => {
  const r = listDir(join(root, 'nope', 'deeper'), { hidden: false, projects: new Map() });
  assert.equal(r.path, root);
  assert.match(r.note ?? '', /bu makinede yok/);
});

test('peek reads hints and the start of the README', () => {
  const p = peek(join(root, 'app'), new Map());
  assert.equal(p.git, true);
  assert.deepEqual(p.markers, ['Node']);
  assert.equal(p.readme?.name, 'README.md');
  assert.match(p.readme?.text ?? '', /hello/);
});

test('new folder: plain names only, never over an existing one', () => {
  assert.equal(makeDir(root, 'yeni').path, join(root, 'yeni'));
  for (const bad of ['', '..', 'a/b', '.']) assert.throws(() => makeDir(root, bad), /Geçersiz/);
  assert.throws(() => makeDir(root, 'yeni'), /zaten var/);
});
