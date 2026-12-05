import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
