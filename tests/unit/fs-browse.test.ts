import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
  assert.ok(r.note?.includes(join(root, 'nope', 'deeper')));
});

test('a missing path below a file falls back to the nearest directory', () => {
  const asked = join(root, 'notes.txt', 'subfolder');
  const result = listDir(asked, { hidden: false, projects: new Map() });
  assert.equal(result.path, root, 'fallback must be a directory, not the existing file');
  assert.deepEqual(result.entries.map((entry) => entry.name), ['app', 'notes.txt']);
  assert.ok(result.note?.includes(asked));
});

test('peek reads hints and the start of the README', () => {
  const p = peek(join(root, 'app'), new Map());
  assert.equal(p.git, true);
  assert.deepEqual(p.markers, ['Node']);
  assert.equal(p.readme?.name, 'README.md');
  assert.match(p.readme?.text ?? '', /hello/);
});

test('peek counts a symlink to a folder as a folder, like listDir', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-fx-link-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const scanned = join(dir, 'scanned');
  mkdirSync(scanned, { recursive: true });
  mkdirSync(join(dir, 'target'));
  mkdirSync(join(scanned, 'plain'));
  symlinkSync(join(dir, 'target'), join(scanned, 'link'));

  const entries = listDir(scanned, { hidden: false, projects: new Map() }).entries;
  assert.equal(entries.find((e) => e.name === 'plain')?.dir, true, 'control: a real folder is a folder');
  assert.equal(entries.find((e) => e.name === 'link')?.dir, true, 'control: a symlink to a folder is a folder');
  const link = join(scanned, 'link');
  assert.equal(listDir(join(link, 'missing'), { hidden: false, projects: new Map() }).path, link);

  const p = peek(scanned, new Map());
  assert.equal(p.folders, 2, 'peek must agree with listDir on both folders');
  assert.equal(p.files, 0, 'a symlinked folder is not a file');
});

test('new folder: plain names only, never over an existing one', () => {
  assert.equal(makeDir(root, 'yeni').path, join(root, 'yeni'));
  for (const bad of ['', '..', 'a/b', '.']) assert.throws(() => makeDir(root, bad));
  assert.throws(() => makeDir(root, 'yeni'));
});

test('folder-first sorting happens before the entry limit', (t) => {
  const big = mkdtempSync(join(tmpdir(), 'sd-fx-big-'));
  t.after(() => rmSync(big, { recursive: true, force: true }));
  for (let i = 0; i < 700; i++) writeFileSync(join(big, `file-${String(i).padStart(4, '0')}.txt`), 'x');
  mkdirSync(join(big, 'z-folder'));

  // The fixture is only meaningful when the folder is past the raw 600-entry cutoff.
  assert.ok(readdirSync(big).indexOf('z-folder') >= 600, 'fixture folder must be created after 600 files');

  const r = listDir(big, { hidden: false, projects: new Map() });
  assert.equal(r.truncated, true);
  assert.ok(r.entries.some((e) => e.name === 'z-folder'), 'folder must survive truncation');
});

test('peek resolves the branch of a linked git worktree', (t) => {
  const worktreeRoot = mkdtempSync(join(tmpdir(), 'sd-fx-worktree-'));
  t.after(() => rmSync(worktreeRoot, { recursive: true, force: true }));
  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  };
  const git = (cwd: string, ...args: string[]) =>
    String(execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: gitEnv })).trim();

  const main = join(worktreeRoot, 'main');
  const attached = join(worktreeRoot, 'attached');
  const detached = join(worktreeRoot, 'detached');
  mkdirSync(main, { recursive: true });
  git(main, 'init', '-q', '-b', 'main');
  writeFileSync(join(main, 'f.txt'), 'x\n');
  git(main, 'add', '.');
  git(main, 'commit', '-qm', 'init');
  git(main, 'worktree', 'add', '-q', '-b', 'feature', attached);
  git(main, 'worktree', 'add', '-q', '--detach', detached);

  const featureBranch = git(attached, 'symbolic-ref', '--short', 'HEAD');
  const detachedHead = git(detached, 'rev-parse', '--short=10', 'HEAD');

  const normal = peek(main, new Map());
  assert.equal(normal.git, true, 'control: a normal repository is recognised as Git');
  assert.equal(normal.branch, 'main', 'control: a normal repository reports its branch');

  const linked = peek(attached, new Map());
  assert.equal(linked.git, true, 'control: a linked worktree is recognised as Git');
  assert.equal(linked.branch, featureBranch, 'FAIL: a linked worktree branch was reported as unknown');

  const head = peek(detached, new Map());
  assert.equal(head.git, true, 'control: a detached linked worktree is recognised as Git');
  assert.equal(head.branch, detachedHead, 'FAIL: a detached linked worktree HEAD was reported as unknown');
});

test('README preview does not split a multi-byte character at the byte boundary', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-fx-utf8-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const emoji = '😀';
  const pad = '汉'; // three bytes per code point: 1332 * 3 = 3996
  const previewOf = (body: string) => {
    writeFileSync(join(dir, 'README.md'), body);
    return peek(dir, new Map()).readme?.text ?? '';
  };

  const whole = previewOf(`${pad.repeat(1332)}${emoji}\nwhole`);
  assert.ok(whole.includes(emoji), 'control: a character fully inside the byte window is visible');
  assert.ok(!whole.includes('\uFFFD'), 'control: no replacement character');

  // x starts at byte 3996; emoji starts at byte 3997 and a 4000-byte read ends inside it.
  const split = previewOf(`${pad.repeat(1332)}x${emoji}\nsplit`);
  assert.ok(split.startsWith(`${pad.repeat(1332)}x`), 'the complete preview prefix must stay intact');
  assert.ok(!split.includes('\uFFFD'), 'an incomplete trailing character must not become U+FFFD');
});
