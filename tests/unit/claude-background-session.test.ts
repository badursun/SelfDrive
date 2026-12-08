import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// A fake HOME with one Claude transcript and a fake `claude` on PATH that records how it was called.
const root = mkdtempSync(join(tmpdir(), 'sd-claude-bg-'));
process.env.HOME = join(root, 'home');
process.env.SELFDRIVE_HOME = join(root, 'data');
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'calls');
writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "$@" >> '${calls}'\n[ "$2" = "bg-1111" ] && exit 0\nexit 1\n`);
chmodSync(join(bin, 'claude'), 0o755);
process.env.PATH = `${bin}:${process.env.PATH}`;
const proj = join(process.env.HOME, '.claude', 'projects', 'p');
mkdirSync(proj, { recursive: true });
for (const id of ['bg-1111', 'fg-2222']) writeFileSync(join(proj, `${id}.jsonl`), '{}\n');

const { claudeSessionArgs, handleClaudeSharedHook } = await import('../../server/adapters/claudeShared.ts');

const host = (sessionId: string, events: string[]) =>
  ({ role: 'developer', session: { sessionId, resumable: true }, onEvent: (_k: string, t: string) => events.push(t), saveSession: () => {} }) as any;

test('a session left in Claude\'s background daemon is stopped before it is resumed', () => {
  const fg: string[] = [];
  assert.deepEqual(claudeSessionArgs(host('fg-2222', fg), 'new'), ['--resume', 'fg-2222']);
  assert.equal(fg.length, 0, 'control: nothing in the background, nothing reported');

  const bg: string[] = [];
  assert.deepEqual(claudeSessionArgs(host('bg-1111', bg), 'new'), ['--resume', 'bg-1111']);
  assert.match(bg.join('\n'), /still running in the background/);
  assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n'), ['stop fg-2222', 'stop bg-1111']);
});

test('a SelfDrive-managed Claude CLI stops a background session without being on PATH', () => {
  const managedDir = join(process.env.SELFDRIVE_HOME!, 'tools', 'bin');
  mkdirSync(managedDir, { recursive: true });
  const managed = join(managedDir, 'claude');
  const managedCalls = join(root, 'managed-calls');
  writeFileSync(managed, `#!/bin/sh\necho "$@" >> '${managedCalls}'\nexit 1\n`, { mode: 0o755 });
  chmodSync(managed, 0o755);
  const emptyPath = mkdtempSync(join(tmpdir(), 'sd-no-claude-'));
  const previousPath = process.env.PATH;
  process.env.PATH = emptyPath;
  try {
    const events: string[] = [];
    assert.deepEqual(claudeSessionArgs(host('bg-1111', events), 'new'), ['--resume', 'bg-1111']);
    assert.equal(readFileSync(managedCalls, 'utf8').trim(), 'stop bg-1111', 'the managed CLI must stop the background session');
  } finally {
    process.env.PATH = previousPath;
    rmSync(managed, { force: true });
    rmSync(emptyPath, { recursive: true, force: true });
  }
});

test('a Claude tool result with a textual nonzero exit code is recorded as failed', () => {
  const capture = (stdout: string) => {
    const done: any[] = [];
    const agent: any = { tool: null, setTool(tool: any) { this.tool = tool; } };
    const host: any = { role: 'developer', onToolDone: (tool: any) => done.push(tool) };
    handleClaudeSharedHook(
      agent,
      host,
      'PostToolUse',
      { tool_name: 'Bash', tool_input: { command: 'pnpm test' }, tool_response: { stdout } },
      { canDefer: false },
    );
    return done.at(-1);
  };

  const ok = capture('tests passed\nExit code: 0\n');
  assert.notEqual(ok.ok, false, 'control: a zero exit code must not be recorded as a failure');

  const failed = capture('one test failed\nExit code: 1\n');
  assert.equal(failed.ok, false, 'a Claude tool result with "Exit code: 1" must be recorded as failed');
});
