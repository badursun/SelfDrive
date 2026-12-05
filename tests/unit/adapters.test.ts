import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// The adapter registry reads this file from SELFDRIVE_HOME, so this test owns its data folder.
const home = mkdtempSync(join(tmpdir(), 'sd-adapters-'));
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

const { ADAPTERS_FILE } = await import('../../server/config.ts');
const { adapters, getAdapter } = await import('../../server/adapters/registry.ts');

test('a wrong-shape adapters.json is ignored without breaking built-in adapters', () => {
  writeFileSync(ADAPTERS_FILE, JSON.stringify([{ id: 'proof', terminal: { command: '/bin/sh' } }]));
  const control = adapters();
  assert.ok(control.length >= 4, 'control: built-ins plus custom adapter should load');
  assert.ok(control.some((a) => a.id === 'proof'), 'control: custom adapter should be present');

  writeFileSync(ADAPTERS_FILE, JSON.stringify({ id: 'proof', terminal: { command: '/bin/sh' } }));
  const after = adapters();
  assert.ok(after.length >= 3, 'built-in adapters should still load');
  assert.equal(after.some((a) => a.id === 'proof'), false, 'object config must not add an adapter');
});

test('Codex chains a user notify written with TOML literal strings', () => {
  const codexHome = mkdtempSync(join(tmpdir(), 'sd-codex-home-'));
  mkdirSync(join(codexHome, '.codex'), { recursive: true });
  const prevHome = process.env.HOME;
  process.env.HOME = codexHome;
  try {
    const host = {
      project: { id: 'p', path: '/tmp', name: 'Test' },
      role: 'developer',
      mcpUrl: 'http://127.0.0.1:1',
      hookUrl: 'http://127.0.0.1:1',
      systemPrompt: '',
      session: null,
      termSize: null,
      autoApprove: false,
      livePermission: 'auto',
      pendingRestart: false,
      onStatus() {},
      onChat() {},
      onChatDelta() {},
      onPty() {},
      onTurnStart() {},
      onTurnEnd() {},
      onEvent() {},
      onFailure() {},
      onSubagent() {},
      onToolDone() {},
      runningSubagents: () => 0,
      saveSession() {},
    };
    const args = (notifyLine: string) => {
      writeFileSync(join(codexHome, '.codex', 'config.toml'), `${notifyLine}\n`);
      const agent = getAdapter('codex')!.create('terminal', host as any, { adapter: 'codex', model: null, effort: null, permission: 'auto' }, '/bin/true');
      return (agent as any).launch.args as string[];
    };
    const control = args('notify = ["node", "/tmp/user-notify.mjs"]');
    assert.ok(control.some((a) => a.startsWith('notify=') && a.includes('/tmp/user-notify.mjs')), 'double-quoted control should chain the user notify');
    const target = args("notify = ['node', '/tmp/user-notify.mjs']");
    assert.ok(target.some((a) => a.startsWith('notify=') && a.includes('/tmp/user-notify.mjs')), 'single-quoted TOML literal notify should chain the user notify');
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
  }
});
