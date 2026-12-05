import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// loginState spawns the CLI and reads config, so this test owns its data folder and fake binary.
const home = mkdtempSync(join(tmpdir(), 'sd-tools-'));
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

const { loginState, runTool } = await import('../../server/tools.ts');

const bin = join(home, 'fake-codex');
writeFileSync(bin, '#!/bin/sh\nprintf "%s\\n" "${SD_FAKE_CODEX_OUT:-}"\n');
chmodSync(bin, 0o755);
const opencodeBin = join(home, 'fake-opencode');
writeFileSync(opencodeBin, '#!/bin/sh\nprintf "%s\\n" "${SD_FAKE_OPENCODE_OUT:-}"\n');
chmodSync(opencodeBin, 0o755);

const status = (output: string) => {
  process.env.SD_FAKE_CODEX_OUT = output;
  return loginState('codex', bin);
};
const opencodeStatus = (output: string) => {
  process.env.SD_FAKE_OPENCODE_OUT = output;
  return loginState('opencode', opencodeBin);
};

test('Codex login status treats "not logged in" as signed out', async () => {
  const control = await status('Logged in');
  assert.equal(control.loggedIn, true, `control: ${control.detail}`);

  const signedOut = await status('Not logged in');
  assert.equal(signedOut.loggedIn, false, `output: ${signedOut.detail}`);

  const unknown = await status('No credentials found');
  assert.equal(unknown.loggedIn, null, `unknown output: ${unknown.detail}`);
});

test('opencode login status treats "No credentials stored" as signed out', async () => {
  const control = await opencodeStatus('opencode: Anthropic OAuth (stored)');
  assert.equal(control.loggedIn, true, `control: ${control.detail}`);

  const signedOut = await opencodeStatus('No credentials stored');
  assert.equal(signedOut.loggedIn, false, `output: ${signedOut.detail}`);

  const noApi = await opencodeStatus('No API keys stored');
  assert.equal(noApi.loggedIn, false, `output: ${noApi.detail}`);
});

test('a failed npm spawn settles a tool job once and keeps the spawn cause', async () => {
  const fakeBin = join(home, 'fake-npm-bin');
  mkdirSync(fakeBin, { recursive: true });
  const npm = join(fakeBin, 'npm');
  const execPath = Object.getOwnPropertyDescriptor(process, 'execPath')!;
  const path = process.env.PATH;
  Object.defineProperty(process, 'execPath', { value: join(fakeBin, 'node'), configurable: true });
  const settled = async (job: { state: string }) => {
    for (let i = 0; i < 100 && job.state === 'running'; i++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 60));
  };
  try {
    writeFileSync(npm, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    chmodSync(npm, 0o755);
    const control = runTool('claude', 'uninstall');
    await settled(control);
    assert.equal(control.state, 'ok', `control job state: ${control.state}`);

    unlinkSync(npm);
    process.env.PATH = ''; // no system npm fallback for the missing binary
    let calls = 0;
    const job = runTool('codex', 'uninstall', () => calls++);
    await settled(job);
    assert.equal(job.state, 'error', `job state: ${job.state}`);
    assert.equal(calls, 1, `completion callback count: ${calls}`);
    assert.match(job.error ?? '', /ENOENT|spawn/i, `job error lost the spawn cause: ${job.error}`);
  } finally {
    Object.defineProperty(process, 'execPath', execPath);
    if (path === undefined) delete process.env.PATH;
    else process.env.PATH = path;
  }
});
