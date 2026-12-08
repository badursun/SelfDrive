import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const root = mkdtempSync(join(tmpdir(), 'sd-codex-rollout-'));
const home = join(root, 'home');
const data = join(root, 'data');
mkdirSync(home, { recursive: true });
mkdirSync(data, { recursive: true });
process.env.HOME = home;
process.env.SELFDRIVE_HOME = data;
process.env.SELFDRIVE_PORT = '4391';

const { CodexRolloutWatcher, parseCodexRollout } = await import('../../server/adapters/codexRollout.ts');

after(() => rmSync(root, { recursive: true, force: true }));

const now = new Date();
const dir = join(
  home,
  '.codex',
  'sessions',
  String(now.getFullYear()),
  String(now.getMonth() + 1).padStart(2, '0'),
  String(now.getDate()).padStart(2, '0'),
);
mkdirSync(dir, { recursive: true });

const meta = (id: string, cwd: string) =>
  JSON.stringify({ timestamp: new Date().toISOString(), type: 'session_meta', payload: { id, cwd, timestamp: new Date().toISOString(), source: {} } });
const token = (used: number) =>
  JSON.stringify({
    timestamp: new Date().toISOString(),
    type: 'event_msg',
    payload: { type: 'token_count', info: { last_token_usage: { input_tokens: used }, model_context_window: 100 } },
  });
const padding = JSON.stringify({ type: 'noop', data: 'x'.repeat(2000) });

function session(name: string, cwd: string) {
  const path = join(dir, `rollout-${name}.jsonl`);
  writeFileSync(path, `${meta(name, cwd)}\n${token(10)}\n${padding}\n`);
  const contexts: [number, number | null][] = [];
  const watcher = new CodexRolloutWatcher({
    cwd,
    since: Date.now() - 60_000,
    knownId: null,
    onMain() {},
    onContext: (used, window) => contexts.push([used, window]),
    onSubagent() {},
  });
  watcher.start();
  watcher.stop();
  return { path, contexts, watcher };
}

test('Codex rollout watcher keeps tailing after a transcript is truncated', () => {
  const control = session('normal-append', '/tmp/normal-project');
  appendFileSync(control.path, `${token(20)}\n`);
  control.watcher.start();
  control.watcher.stop();
  assert.deepEqual(control.contexts, [[10, 100], [20, 100]], 'a normal append still delivers the next token count');

  const cwd = '/tmp/truncated-project';
  const target = session('truncated-append', cwd);
  assert.deepEqual(target.contexts, [[10, 100]], 'initial token count is read');
  writeFileSync(target.path, `${meta('truncated-append', cwd)}\n`);
  appendFileSync(target.path, `${token(20)}\n`);
  target.watcher.start();
  target.watcher.stop();
  assert.deepEqual(target.contexts, [[10, 100], [20, 100]], 'a new line after truncation must be read');
});

test('Codex rollout watcher follows a resumed session from an older date folder', () => {
  const old = new Date(Date.now() - 5 * 86400_000);
  const oldDir = join(
    home,
    '.codex',
    'sessions',
    String(old.getFullYear()),
    String(old.getMonth() + 1).padStart(2, '0'),
    String(old.getDate()).padStart(2, '0'),
  );
  mkdirSync(oldDir, { recursive: true });
  const id = 'resumed-old-session';
  const cwd = '/tmp/resumed-project';
  const path = join(oldDir, `rollout-${id}.jsonl`);
  writeFileSync(path, `${meta(id, cwd)}\n${token(10)}\n`);
  const contexts: [number, number | null][] = [];
  const watcher = new CodexRolloutWatcher({
    cwd,
    since: Date.now() - 60_000,
    knownId: id,
    onMain() {},
    onContext: (used, window) => contexts.push([used, window]),
    onSubagent() {},
  });
  watcher.start();
  watcher.stop();
  assert.deepEqual(contexts, [[10, 100]], 'the resumed transcript in an old date folder is read');

  appendFileSync(path, `${token(20)}\n`);
  watcher.start();
  watcher.stop();
  assert.deepEqual(contexts, [[10, 100], [20, 100]], 'new lines in the resumed session are tailed');
});

test('Codex rollout watcher keeps a multi-byte character split across the read boundary', async () => {
  // The module's sessions root is fixed at import time from this file's `home`: write there, one rollout per
  // scenario in its own day folder (a leftover file would be followed instead, same cwd).
  const CHUNK = 4 * 1024 * 1024;
  const emoji = '😀';
  const cwd = '/tmp/boundary-project';
  const lineFor = (pad: number) =>
    JSON.stringify({
      type: 'response_item',
      payload: { type: 'function_call', call_id: 'call-1', name: 'shell', pad: 'x'.repeat(pad), arguments: JSON.stringify({ cmd: `say ${emoji}` }) },
    });
  const run = async (split: boolean, daysAgo: number) => {
    const now = new Date();
    const folder = new Date(now.getTime() - daysAgo * 86400_000);
    const dayDir = join(home, '.codex', 'sessions', String(folder.getFullYear()), String(folder.getMonth() + 1).padStart(2, '0'), String(folder.getDate()).padStart(2, '0'));
    mkdirSync(dayDir, { recursive: true });
    const meta = JSON.stringify({ type: 'session_meta', payload: { id: `boundary-${split}`, timestamp: now.toISOString(), cwd, source: {} } });
    const target = CHUNK - 2 - Buffer.byteLength(`${meta}\n`, 'utf8');
    let pad = 1;
    pad += target - Buffer.byteLength(lineFor(pad).slice(0, lineFor(pad).indexOf(emoji)), 'utf8');
    if (!split) pad -= 6; // the whole character stays inside the first read
    const output = JSON.stringify({ type: 'response_item', payload: { type: 'function_call_output', call_id: 'call-1', output: 'done' } });
    writeFileSync(join(dayDir, 'rollout-only.jsonl'), `${meta}\n${lineFor(pad)}\n${output}\n`);
    const done: { detail: string }[] = [];
    const watcher = new CodexRolloutWatcher({ cwd, since: Date.now() - 60_000, knownId: null, onMain() {}, onContext() {}, onSubagent() {}, onToolDone: (t) => done.push(t) });
    // Two scans: the read that ends inside the line only completes it on the next one.
    for (let pass = 0; pass < 2; pass++) {
      watcher.start();
      watcher.stop();
    }
    rmSync(dayDir, { recursive: true, force: true });
    return done;
  };
  const control = await run(false, 0);
  assert.deepEqual(control.map((x) => x.detail), [`say ${emoji}`], 'control: a whole character inside the read is kept');
  const split = await run(true, 1);
  assert.deepEqual(split.map((x) => x.detail), [`say ${emoji}`], 'a character split across two reads must be decoded once, whole, not as U+FFFD');
});

test('parseCodexRollout marks commands with a non-zero exit as failed', () => {
  const stamp = new Date().toISOString();
  const command = (name: string, output: string) => {
    const path = join(root, `rollout-status-${name}.jsonl`);
    writeFileSync(
      path,
      [
        JSON.stringify({ timestamp: stamp, type: 'session_meta', payload: { id: name, cwd: '/tmp', timestamp: stamp, source: {} } }),
        JSON.stringify({
          timestamp: stamp,
          type: 'response_item',
          payload: { type: 'function_call', name: 'shell', call_id: 'call-1', arguments: JSON.stringify({ command: ['node check.mjs'] }) },
        }),
        JSON.stringify({ timestamp: stamp, type: 'response_item', payload: { type: 'function_call_output', call_id: 'call-1', output } }),
      ].join('\n') + '\n',
    );
    return parseCodexRollout(path, 'developer').find((x) => x.kind === 'command');
  };

  assert.equal(command('ok', 'Process exited with code 0\nchecks passed')?.status, 'ok', 'zero exit stays ok');
  assert.equal(command('unknown', 'plain output')?.status, 'ok', 'unknown status is not marked failed');
  assert.equal(command('failed', 'Process exited with code 1\nchecks failed')?.status, 'error', 'non-zero exit must be shown as failed');
});
