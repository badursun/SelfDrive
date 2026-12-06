import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createDoc, linkDoc, listDocs, removeDoc, updateDoc, writeDoc } from '../../server/projectDocs.ts';

const repo = (files: Record<string, string>) => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-docs-'));
  for (const [f, c] of Object.entries(files)) writeFileSync(join(dir, f), c);
  return dir;
};
const read = (dir: string, f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : null);

test('only CLAUDE.md: the block goes there, the user text is kept, nothing else is created', () => {
  const dir = repo({ 'CLAUDE.md': '# My rules\nKeep it simple.\n' });
  createDoc(dir, 'Skill Matrix', '# Skill matrix\n', { mandatory: true });
  const claude = read(dir, 'CLAUDE.md')!;
  assert.match(claude, /^# My rules\nKeep it simple\.\n/);
  assert.match(claude, /docs\/agents\/skill-matrix\.md.*MUST read/);
  assert.equal(read(dir, 'AGENTS.md'), null);
});

test('only AGENTS.md: a CLAUDE.md importing it is created', () => {
  const dir = repo({ 'AGENTS.md': '# Agents\n' });
  createDoc(dir, 'notes', '# Notes\n');
  assert.equal(read(dir, 'CLAUDE.md'), '@AGENTS.md\n');
  assert.match(read(dir, 'AGENTS.md')!, /selfdrive:docs:start/);
});

test('a CLAUDE.md import of a missing AGENTS.md gets the managed block in a new AGENTS.md', () => {
  const dir = repo({ 'CLAUDE.md': '@AGENTS.md\n# My rules\n' });
  createDoc(dir, 'project-notes', '# Project notes\n');
  assert.match(read(dir, 'AGENTS.md') ?? '', /selfdrive:docs:start/, 'the imported file must hold the document block');
  assert.match(read(dir, 'CLAUDE.md') ?? '', /@AGENTS\.md/, 'the user-owned import is kept');
});

test('removing every document restores the file exactly; referenced repo files are left alone', () => {
  const original = '# My rules\nKeep it simple.\n';
  const dir = repo({ 'CLAUDE.md': original, 'arch.md': '# Architecture\n' });
  createDoc(dir, 'a', '# A\n');
  linkDoc(dir, 'arch.md');
  for (const d of listDocs(dir)) removeDoc(dir, d.path);
  assert.equal(read(dir, 'CLAUDE.md'), original);
  assert.ok(existsSync(join(dir, 'arch.md')));
});

test('document round-trip preserves user-owned leading whitespace', () => {
  for (const name of ['CLAUDE.md', 'AGENTS.md']) {
    const original = '\n\n# Rules\nKeep it simple.\n';
    const dir = repo({ [name]: original });
    createDoc(dir, 'notes', '# Notes\n');
    for (const d of listDocs(dir)) removeDoc(dir, d.path);
    assert.equal(read(dir, name), original, `${name} should be restored byte-for-byte`);
  }
});

test('paths outside the project are refused', () => {
  const dir = repo({ 'CLAUDE.md': '' });
  for (const bad of ['../x.md', '/etc/passwd', 'docs/../../x']) assert.throws(() => linkDoc(dir, bad));
});

test('created documents use an extension the write path accepts', () => {
  const control = repo({ 'CLAUDE.md': '' });
  const path = createDoc(control, 'Notes', '# Notes\n');
  writeDoc(control, path, '# Updated\n');
  assert.equal(read(control, path), '# Updated\n');

  const target = repo({ 'CLAUDE.md': '' });
  assert.throws(() => createDoc(target, 'notes.bak', '# Notes\n'), /yalnızca metin|text/i);
});

test('creating a document requires a real name, not an undefined string', () => {
  const dir = repo({ 'CLAUDE.md': '' });
  assert.throws(() => createDoc(dir, undefined as any, '# Missing\n'), /Ad gerekli|Name is required/i);
  assert.equal(read(dir, 'docs/agents/undefined.md'), null, 'no file named "undefined" may be created');

  const control = repo({ 'CLAUDE.md': '' });
  const path = createDoc(control, 'valid-name.md', '# Valid\n');
  assert.equal(path, 'docs/agents/valid-name.md', 'control: a real name still creates the document');
});

test('replacement patterns in document titles and hints are written literally', () => {
  // "$&" and "$'" are String.replace replacement patterns. They reach the managed block as the
  // replacement text, so they must be inserted literally instead of expanding the block or the file.
  for (const patch of [{ title: 'Pricing $& rules' }, { title: "Pricing $' rules" }, { when: 'before $& migration work' }]) {
    const dir = repo({ 'CLAUDE.md': '# My rules\nKeep it simple.\n' });
    const doc = createDoc(dir, 'guide', '# Setup guide\n');
    updateDoc(dir, doc, patch);
    const claude = read(dir, 'CLAUDE.md')!;
    const text = patch.title ?? patch.when!;
    assert.ok(claude.includes(text), `${text} should appear literally`);
    assert.equal(claude.match(/<!-- selfdrive:docs:start -->/g)?.length, 1, 'exactly one managed block');
    assert.equal(claude.match(/<!-- selfdrive:docs:end -->/g)?.length, 1, 'exactly one block end');
    assert.match(claude, /^# My rules\nKeep it simple\.\n/, 'the user-owned prefix is untouched');
  }
});
