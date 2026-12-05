import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// loginState spawns the CLI and reads config, so this test owns its data folder and fake binary.
const home = mkdtempSync(join(tmpdir(), 'sd-tools-'));
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

const { loginState } = await import('../../server/tools.ts');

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
