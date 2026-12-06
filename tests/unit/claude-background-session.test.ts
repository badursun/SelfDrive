import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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

const { claudeSessionArgs } = await import('../../server/adapters/claudeShared.ts');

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
