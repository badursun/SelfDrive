import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const ORIGINAL_HOME = process.env.HOME;

test('Codex sessions fall back to rollout scanning when ~/.codex is absent', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sd-session-list-'));
  const home = join(root, 'home');
  const project = join(root, 'project');
  mkdirSync(home);
  mkdirSync(project);
  t.after(() => {
    if (ORIGINAL_HOME === undefined) delete process.env.HOME;
    else process.env.HOME = ORIGINAL_HOME;
    rmSync(root, { recursive: true, force: true });
  });
  process.env.HOME = home;

  const { codexSessions } = await import('../../server/sessionList.ts');

  // Control: a Codex folder with no state database already uses the rollout fallback.
  const codex = join(home, '.codex');
  mkdirSync(codex);
  assert.deepEqual(codexSessions(project), [], 'empty Codex folder must produce an empty fallback list');

  // The missing folder is common on machines that only use Claude; it must behave the same.
  rmSync(codex, { recursive: true, force: true });
  assert.deepEqual(codexSessions(project), [], 'absent Codex folder must produce an empty fallback list');
});

test('Claude session lookup uses the CLI project slug for paths with spaces', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sd-claude-slug-'));
  const home = join(root, 'home');
  mkdirSync(home);
  t.after(() => {
    if (ORIGINAL_HOME === undefined) delete process.env.HOME;
    else process.env.HOME = ORIGINAL_HOME;
    rmSync(root, { recursive: true, force: true });
  });
  process.env.HOME = home;

  // Installed Claude Code replaces every non-alphanumeric path character with '-'.
  const cliSlug = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, '-');
  const transcript =
    [JSON.stringify({ type: 'user', message: { content: 'x'.repeat(300) } }), JSON.stringify({ type: 'assistant', message: { content: 'ok' } })].join('\n') + '\n';
  const addSession = (cwd: string, id: string) => {
    const dir = join(home, '.claude', 'projects', cliSlug(cwd));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${id}.jsonl`), transcript);
  };
  const plain = '/plainapp';
  const spaced = '/my project';
  addSession(plain, 'plain-session');
  addSession(spaced, 'spaced-session');

  const { claudeSessions } = await import('../../server/sessionList.ts');
  assert.deepEqual(claudeSessions(plain).map((s) => s.id), ['plain-session'], 'plain path control');
  assert.deepEqual(claudeSessions(spaced).map((s) => s.id), ['spaced-session'], 'path with a space');
});

test('Claude session recovery reads a final JSONL line without a trailing newline', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sd-session-no-newline-'));
  const home = join(root, 'home');
  mkdirSync(home);
  t.after(() => {
    if (ORIGINAL_HOME === undefined) delete process.env.HOME;
    else process.env.HOME = ORIGINAL_HOME;
    rmSync(root, { recursive: true, force: true });
  });
  process.env.HOME = home;

  const { claudeSessions } = await import('../../server/sessionList.ts');
  const line = JSON.stringify({ type: 'user', message: { content: `Recover this session ${'x'.repeat(260)}` } });
  const addSession = (cwd: string, id: string, text: string) => {
    const dir = join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${id}.jsonl`), text);
  };

  const controlCwd = '/session-with-newline';
  addSession(controlCwd, 'newline-session', `${line}\n`);
  assert.deepEqual(claudeSessions(controlCwd).map((s) => s.id), ['newline-session'], 'control: newline-terminated transcript');

  const targetCwd = '/session-without-newline';
  addSession(targetCwd, 'no-newline-session', line);
  assert.deepEqual(claudeSessions(targetCwd).map((s) => s.id), ['no-newline-session'], 'a valid last JSONL line must be read without a trailing newline');
});

test('a short valid Claude transcript is listed for resume', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sd-claude-short-'));
  const home = join(root, 'home');
  mkdirSync(home);
  t.after(() => {
    if (ORIGINAL_HOME === undefined) delete process.env.HOME;
    else process.env.HOME = ORIGINAL_HOME;
    rmSync(root, { recursive: true, force: true });
  });
  process.env.HOME = home;

  const { claudeSessions, claudeProjectDir } = await import('../../server/sessionList.ts');
  const add = (cwd: string, id: string, assistant: string) => {
    const dir = join(home, '.claude', 'projects', claudeProjectDir(cwd));
    mkdirSync(dir, { recursive: true });
    const transcript =
      [JSON.stringify({ type: 'user', message: { content: 'Resume this short session' } }), JSON.stringify({ type: 'assistant', message: { content: assistant } })].join('\n') + '\n';
    writeFileSync(join(dir, `${id}.jsonl`), transcript);
    return Buffer.byteLength(transcript);
  };

  const controlCwd = '/padded-transcript';
  const controlBytes = add(controlCwd, 'padded-session', `ok${' '.repeat(200)}`);
  assert.ok(controlBytes > 200, 'setup: control transcript must be above the old cutoff');
  assert.deepEqual(claudeSessions(controlCwd).map((s) => s.id), ['padded-session'], 'control: a padded transcript is listed');

  const shortCwd = '/short-transcript';
  const shortBytes = add(shortCwd, 'short-session', 'ok');
  assert.ok(shortBytes < 200, 'setup: target transcript must be below the old cutoff');
  assert.deepEqual(claudeSessions(shortCwd).map((s) => s.id), ['short-session'], 'a real short session must be resumable');
});

test("Claude's project folder name: every non letter/digit becomes a dash (spaces too)", async () => {
  const { claudeProjectDir } = await import('../../server/sessionList.ts');
  assert.equal(claudeProjectDir('/Users/me/Developer/projects/My Game Studio'), '-Users-me-Developer-projects-My-Game-Studio');
  assert.equal(claudeProjectDir('/Users/me/my.app'), '-Users-me-my-app');
  assert.equal(claudeProjectDir('/Users/me/Çalışma_alanı'), '-Users-me--al--ma-alan-');
});

test('a Codex conversation started elsewhere counts for the folder its commands ran in', async () => {
  const { ranIn } = await import('../../server/sessionList.ts');
  const dir = mkdtempSync(join(tmpdir(), 'sd-rollout-'));
  const f = join(dir, 'rollout.jsonl');
  writeFileSync(f, '{"type":"session_meta","payload":{"cwd":"/Users/me/Documents/Codex/x"}}\n' + 'x'.repeat(9 * 1024 * 1024) + '\n{"cmd":["ls"],"cwd":"file:///Users/me/My%20Game%20Studio"}\n');
  assert.equal(ranIn(f, '/Users/me/My Game Studio'), true, 'URL form, past the first 8 MB chunk');
  assert.equal(ranIn(f, '/Users/me/My Game'), false, 'a folder whose name is only a prefix does not count');
  writeFileSync(f, '{"cwd":"/Users/me/My Game Studio/packages/api"}\n');
  assert.equal(ranIn(f, '/Users/me/My Game Studio'), true, 'a subfolder counts');
});

test('a transcript removed between the listing and the stat is skipped', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sd-session-race-'));
  const home = join(root, 'home');
  mkdirSync(home);
  t.after(() => {
    if (ORIGINAL_HOME === undefined) delete process.env.HOME;
    else process.env.HOME = ORIGINAL_HOME;
    rmSync(root, { recursive: true, force: true });
  });
  process.env.HOME = home;
  const cwd = '/my project';
  const dir = join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(dir, { recursive: true });
  const transcript =
    [JSON.stringify({ type: 'user', message: { content: 'x'.repeat(300) } }), JSON.stringify({ type: 'assistant', message: { content: 'ok' } })].join('\n') + '\n';
  writeFileSync(join(dir, 'real.jsonl'), transcript);
  const { claudeSessions } = await import('../../server/sessionList.ts');
  assert.deepEqual(claudeSessions(cwd).map((s) => s.id), ['real'], 'control: the existing transcript is listed');

  // Simulate the race: the listing still names a transcript that statSync can no longer see.
  const require = createRequire(import.meta.url);
  const fs = require('node:fs');
  const origReaddir = fs.readdirSync;
  const origStat = fs.statSync;
  fs.readdirSync = (p: any, ...a: any[]) => {
    const names = origReaddir(p, ...a);
    return String(p) === dir ? [...names, 'vanished.jsonl'] : names;
  };
  fs.statSync = (p: any, ...a: any[]) => {
    if (String(p).endsWith('/vanished.jsonl')) {
      const e: any = new Error('ENOENT: no such file or directory');
      e.code = 'ENOENT';
      throw e;
    }
    return origStat(p, ...a);
  };
  syncBuiltinESMExports();
  try {
    assert.deepEqual(claudeSessions(cwd).map((s) => s.id), ['real'], 'the vanished transcript must not hide the remaining one');
  } finally {
    fs.readdirSync = origReaddir;
    fs.statSync = origStat;
    syncBuiltinESMExports();
  }
});

test('an empty Codex state index does not hide a rollout conversation', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sd-codex-empty-'));
  const home = join(root, 'home');
  mkdirSync(home);
  t.after(() => {
    if (ORIGINAL_HOME === undefined) delete process.env.HOME;
    else process.env.HOME = ORIGINAL_HOME;
    rmSync(root, { recursive: true, force: true });
  });
  process.env.HOME = home;
  const cwd = '/codex-project';
  const codex = join(home, '.codex');
  const now = new Date();
  const day = join(codex, 'sessions', String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0'));
  mkdirSync(day, { recursive: true });
  writeFileSync(
    join(day, 'rollout-1.jsonl'),
    [
      JSON.stringify({ type: 'session_meta', payload: { id: 'sess-1', cwd } }),
      JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ text: 'hello' }] } }),
    ].join('\n') + '\n',
  );
  const { codexSessions } = await import('../../server/sessionList.ts');
  assert.deepEqual(codexSessions(cwd).map((s) => s.id), ['sess-1'], 'control: the rollout is visible');

  // A Codex state reset leaves a state_N database with an empty thread index while the rollout stays on disk.
  const db = new DatabaseSync(join(codex, 'state_5.sqlite'));
  db.exec(`CREATE TABLE threads (
    id TEXT PRIMARY KEY, name TEXT, title TEXT, first_user_message TEXT, preview TEXT,
    updated_at_ms INTEGER, updated_at INTEGER, archived INTEGER, originator TEXT, rollout_path TEXT,
    cwd TEXT, agent_role TEXT, source TEXT
  )`);
  db.close();
  assert.deepEqual(codexSessions(cwd).map((s) => s.id), ['sess-1'], 'an empty state index must not hide the rollout');
});

test('Codex threads without an originator have no origin label', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sd-codex-origin-'));
  const home = join(root, 'home');
  mkdirSync(home);
  t.after(() => {
    if (ORIGINAL_HOME === undefined) delete process.env.HOME;
    else process.env.HOME = ORIGINAL_HOME;
    rmSync(root, { recursive: true, force: true });
  });
  process.env.HOME = home;
  const cwd = '/codex-origin-project';
  const codex = join(home, '.codex');
  mkdirSync(codex, { recursive: true });
  const rollout = join(codex, 'rollout.jsonl');
  writeFileSync(rollout, JSON.stringify({ type: 'session_meta', payload: { id: 'x', cwd } }) + '\n');
  const db = new DatabaseSync(join(codex, 'state_5.sqlite'));
  db.exec(`CREATE TABLE threads (
    id TEXT PRIMARY KEY, name TEXT, title TEXT, first_user_message TEXT, preview TEXT,
    updated_at_ms INTEGER, updated_at INTEGER, archived INTEGER, originator TEXT, rollout_path TEXT,
    cwd TEXT, agent_role TEXT, source TEXT
  )`);
  const insert = db.prepare(`INSERT INTO threads
    (id, name, title, first_user_message, preview, updated_at_ms, updated_at, archived, originator, rollout_path, cwd, agent_role, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const row = (id: string, originator: string | null) => insert.run(id, id, null, 'first', 'last', Date.now(), null, 0, originator, rollout, cwd, null, '{}');
  row('known-origin', 'codex-tui');
  row('no-origin', null);
  db.close();

  const { codexSessions } = await import('../../server/sessionList.ts');
  const byId = new Map(codexSessions(cwd).map((s) => [s.id, s]));
  assert.equal(byId.get('known-origin')?.origin, 'Codex CLI', 'control: a known origin keeps its label');
  const origin = byId.get('no-origin')?.origin;
  assert.ok(origin === null || origin === undefined, `a thread with no originator must have no origin label, got ${JSON.stringify(origin)}`);
});

test('a Codex thread with no source is listed, while a subagent source stays hidden', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sd-codex-source-'));
  const home = join(root, 'home');
  mkdirSync(home);
  t.after(() => {
    if (ORIGINAL_HOME === undefined) delete process.env.HOME;
    else process.env.HOME = ORIGINAL_HOME;
    rmSync(root, { recursive: true, force: true });
  });
  process.env.HOME = home;
  const cwd = '/codex-source-project';
  const codex = join(home, '.codex');
  mkdirSync(codex, { recursive: true });
  const db = new DatabaseSync(join(codex, 'state_5.sqlite'));
  db.exec(`CREATE TABLE threads (
    id TEXT PRIMARY KEY, name TEXT, title TEXT, first_user_message TEXT, preview TEXT,
    updated_at_ms INTEGER, updated_at INTEGER, archived INTEGER, originator TEXT, rollout_path TEXT,
    cwd TEXT, agent_role TEXT, source TEXT
  )`);
  const insert = db.prepare(`INSERT INTO threads
    (id, name, title, first_user_message, preview, updated_at_ms, updated_at, archived, originator, rollout_path, cwd, agent_role, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const row = (id: string, source: string | null) => insert.run(id, id, null, 'first', 'last', Date.now(), null, 0, null, null, cwd, null, source);
  row('ordinary-source', '{}');
  row('null-source', null);
  row('subagent-source', '{"subagent":true}');
  db.close();

  const { codexSessions } = await import('../../server/sessionList.ts');
  const ids = codexSessions(cwd).map((s) => s.id);
  assert.ok(ids.includes('ordinary-source'), 'control: an ordinary source must stay visible');
  assert.ok(ids.includes('null-source'), 'a thread with no source must not be filtered out as a subagent');
  assert.ok(!ids.includes('subagent-source'), 'control: subagent threads must stay hidden');
});

test('a real Claude prompt starting with "<" is not hidden from the session list', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sd-claude-lt-'));
  const home = join(root, 'home');
  const project = join(root, 'project');
  mkdirSync(home);
  mkdirSync(project);
  t.after(() => {
    if (ORIGINAL_HOME === undefined) delete process.env.HOME;
    else process.env.HOME = ORIGINAL_HOME;
    rmSync(root, { recursive: true, force: true });
  });
  process.env.HOME = home;
  const dir = join(home, '.claude', 'projects', project.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(dir, { recursive: true });
  const add = (id: string, prompt: string) =>
    writeFileSync(
      join(dir, `${id}.jsonl`),
      [JSON.stringify({ type: 'user', message: { content: prompt } }), JSON.stringify({ type: 'assistant', message: { content: 'ok' } })].join('\n') + '\n',
    );
  add('html-session', '<div className="x">hello</div>' + 'x'.repeat(300));
  add('synthetic-session', '<local-command-caveat>caveat' + 'y'.repeat(300));
  const { claudeSessions } = await import('../../server/sessionList.ts');
  const ids = claudeSessions(project).map((s) => s.id);
  assert.ok(ids.includes('html-session'), 'a prompt starting with "<" is real user text, not a synthetic tag');
  assert.ok(!ids.includes('synthetic-session'), 'an injected local-command caveat is still skipped');
});

test('prompts larger than the transcript slices stay readable', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sd-claude-slice-'));
  const home = join(root, 'home');
  const project = join(root, 'project');
  mkdirSync(home);
  mkdirSync(project);
  t.after(() => {
    if (ORIGINAL_HOME === undefined) delete process.env.HOME;
    else process.env.HOME = ORIGINAL_HOME;
    rmSync(root, { recursive: true, force: true });
  });
  process.env.HOME = home;
  const dir = join(home, '.claude', 'projects', project.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(dir, { recursive: true });
  const user = (text: string) => JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text }] } });
  const assistant = (text: string) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  const write = (id: string, first: string, last: string) =>
    writeFileSync(join(dir, `${id}.jsonl`), `${user(first)}\n${assistant('reply')}\n${user(last)}\n`);

  write('control', 'first prompt', 'last prompt');
  write('long-prompts', `first prompt ${'x'.repeat(600 * 1024)}`, `last prompt ${'y'.repeat(600 * 1024)}`);
  const { claudeSessions } = await import('../../server/sessionList.ts');
  const byId = new Map(claudeSessions(project).map((s) => [s.id, s]));

  assert.equal(byId.get('control')?.firstPrompt, 'first prompt', 'control: a short first prompt is read');
  assert.equal(byId.get('control')?.lastPrompt, 'last prompt', 'control: a short final prompt is read');
  assert.ok(byId.get('long-prompts')?.firstPrompt?.startsWith('first prompt'), 'a first prompt larger than the head slice is read');
  assert.ok(byId.get('long-prompts')?.lastPrompt?.startsWith('last prompt'), 'a final prompt larger than the tail slice is read');
});
