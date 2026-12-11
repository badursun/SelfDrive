import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// The adapter registry reads this file from SELFDRIVE_HOME, so this test owns its data folder.
const home = mkdtempSync(join(tmpdir(), 'sd-adapters-'));
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

const { ADAPTERS_FILE } = await import('../../server/config.ts');
const { adapters, adapterInfo, getAdapter, resolveBin } = await import('../../server/adapters/registry.ts');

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

test('malformed custom adapter model metadata does not break the adapter list', async () => {
  const writeSpec = (models: unknown) =>
    writeFileSync(ADAPTERS_FILE, JSON.stringify([{ id: 'custom-models', name: 'Custom', terminal: { command: '/bin/sh' }, models }]));
  try {
    writeSpec(['one']);
    const control = await adapterInfo();
    assert.deepEqual(control.find((a) => a.id === 'custom-models')?.models.map((m) => m.id), ['one'], 'control: valid model metadata survives');

    writeSpec('not-an-array');
    const info = await adapterInfo();
    assert.ok(info.some((a) => a.id === 'claude'), 'built-in adapters must survive malformed custom metadata');
    assert.ok(info.some((a) => a.id === 'custom-models'), 'a usable adapter must not disappear because models is malformed');
    assert.deepEqual(info.find((a) => a.id === 'custom-models')?.models, [], 'malformed model metadata falls back to no models');
  } finally {
    writeFileSync(ADAPTERS_FILE, '[]');
  }
});

test('malformed custom adapter permissions do not break the adapter list', async () => {
  const writeSpec = (permissions: unknown) =>
    writeFileSync(ADAPTERS_FILE, JSON.stringify([{ id: 'custom-perms', name: 'Custom', terminal: { command: '/bin/sh' }, permissions }]));
  try {
    writeSpec([{ id: 'auto', label: 'Auto' }]);
    const control = await adapterInfo();
    assert.equal(control.find((a) => a.id === 'custom-perms')?.permissions[0]?.label, 'Auto', 'control: a valid permission survives');

    writeSpec([null]);
    const info = await adapterInfo();
    const custom = info.find((a) => a.id === 'custom-perms');
    assert.ok(custom, 'a usable adapter must not disappear because a permission is malformed');
    assert.equal(custom.permissions.length, 1, 'a malformed entry must be normalized to a usable default');
    assert.equal(typeof custom.permissions[0].label, 'string', 'every permission must carry a string label');
    assert.equal(custom.defaultPermission, custom.permissions[0].id, 'the default must name a surviving permission');
  } finally {
    writeFileSync(ADAPTERS_FILE, '[]');
  }
});

test('malformed custom adapter args do not break agent creation', () => {
  const writeSpec = (args: unknown) =>
    writeFileSync(ADAPTERS_FILE, JSON.stringify([{ id: 'custom-args', name: 'Custom', terminal: { command: '/bin/true', args }, models: [] }]));
  const host = { project: { id: 'p', path: '/tmp' }, role: 'manager' };
  const config = { adapter: 'custom-args', model: null, effort: null, permission: 'auto' };
  try {
    writeSpec(['--ok']);
    const control = getAdapter('custom-args');
    assert.ok(control, 'control: valid custom adapter is loaded');
    assert.deepEqual((control!.create('terminal', host as any, config, '/bin/true') as any).launch.args, ['--ok'], 'control: valid string args survive');

    writeSpec([null, '--keep', 7]);
    const target = getAdapter('custom-args');
    assert.ok(target, 'a usable adapter must not disappear because an arg is malformed');
    let agent: any;
    assert.doesNotThrow(() => (agent = target!.create('terminal', host as any, config, '/bin/true')), 'malformed args must not crash agent creation');
    assert.deepEqual(agent.launch.args, ['--keep'], 'only string args are passed to the child process');
  } finally {
    writeFileSync(ADAPTERS_FILE, '[]');
  }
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
      runningSubagents: () => 0, turnSettled: () => false,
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
    const bracket = args('notify = ["node", "/tmp/has ] bracket/notify.sh"]');
    assert.ok(
      bracket.some((a) => a.startsWith('notify=') && a.includes('/tmp/has ] bracket/notify.sh')),
      'a quoted TOML string containing ] must still be chained',
    );
    const comment = args('notify = [\n  "node", "/tmp/user-notify.mjs", # a comment with ] in it\n  "/tmp/second-notify.mjs"\n]');
    assert.ok(
      comment.some((a) => a.startsWith('notify=') && a.includes('/tmp/user-notify.mjs') && a.includes('/tmp/second-notify.mjs')),
      'a TOML comment containing ] must not truncate the notify array',
    );
    const unicode = args('notify = ["node", "/tmp/emoji-\\U0001F600/notify.sh"]');
    assert.ok(
      unicode.some((a) => a.startsWith('notify=') && a.includes('/tmp/emoji-😀/notify.sh')),
      'a valid eight-digit TOML unicode escape must be decoded and chained',
    );
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
  }
});

test('an adapter entry without a usable command is skipped, not fatal', () => {
  // control: a complete entry next to the built-ins still loads
  writeFileSync(ADAPTERS_FILE, JSON.stringify([{ id: 'ok', terminal: { command: '/bin/sh' } }]));
  assert.ok(adapters().some((a) => a.id === 'ok'), 'control: a complete entry still loads');

  // a hand-written entry whose runner object is present but carries no command used to reach resolveBin()
  // as `undefined` and throw, so the whole adapter list (and every agent start) failed.
  writeFileSync(ADAPTERS_FILE, JSON.stringify([{ id: 'no-command', acp: {} }, { id: 'no-terminal-command', terminal: {} }]));
  let list: any[] = [];
  assert.doesNotThrow(() => (list = adapters()), 'an entry without a command must not break the registry');
  assert.equal(list.some((a) => a.id === 'no-command'), false, 'an entry with no command is dropped');
  assert.equal(list.some((a) => a.id === 'no-terminal-command'), false, 'an entry with no command is dropped');
  assert.ok(list.some((a) => a.id === 'claude'), 'the built-in adapters survive');

  // a view is offered only when its own runner has a command (create() resolves that runner's command too)
  writeFileSync(ADAPTERS_FILE, JSON.stringify([{ id: 'mixed', acp: { command: '/bin/sh' }, terminal: {} }]));
  const mixed = adapters().find((a) => a.id === 'mixed');
  assert.ok(mixed, 'an entry with one usable runner is still kept');
  assert.deepEqual(mixed!.views, ['chat'], 'only the view whose runner has a command is offered');
  assert.equal(mixed!.command, '/bin/sh', 'the adapter command comes from the usable runner');
});

test('an explicit adapter command must be an executable file', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-resolve-bin-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const executable = join(dir, 'executable');
  const plain = join(dir, 'plain');
  writeFileSync(executable, '#!/bin/sh\nexit 0\n');
  writeFileSync(plain, '#!/bin/sh\nexit 0\n');
  chmodSync(executable, 0o755);
  chmodSync(plain, 0o644);

  assert.equal(resolveBin(executable), executable, 'control: an executable explicit path still resolves');
  assert.equal(resolveBin(plain), null, 'a non-executable path must not be offered as an installed adapter binary');
  assert.equal(resolveBin(dir), null, 'a directory must not be offered as an installed adapter binary');
});

test('permission labels are translated for the interface language', async () => {
  // The labels travel to the browser as data (`adapterInfo()`), so they bypass the normal t('…') call sites:
  // they used to stay English in every language, leaving a Turkish/German/Spanish/Russian user with an
  // untranslated permission menu (the control that decides how much an agent may do).
  writeFileSync(ADAPTERS_FILE, '[]');
  const db = await import('../../server/db.ts');
  const { adapterInfo } = await import('../../server/adapters/registry.ts');
  const labelsUnder = async (lang: string) => {
    db.globalSettings.set({ ...db.globalSettings.get(), uiLanguage: lang });
    const info = await adapterInfo();
    return Object.fromEntries(info.map((a) => [a.id, a.permissions.map((p) => p.label)]));
  };

  const en = await labelsUnder('en');
  const de = await labelsUnder('de');
  const tr = await labelsUnder('tr');
  db.globalSettings.set({ ...db.globalSettings.get(), uiLanguage: 'en' });

  // control: the same adapters and options are offered whatever the language — only the text may change
  assert.deepEqual(Object.keys(en).sort(), Object.keys(de).sort(), 'control: the same adapters in every language');
  assert.deepEqual(Object.keys(en).sort(), Object.keys(tr).sort(), 'control: the same adapters in every language');
  assert.ok(en.claude?.length === 6 && en.codex?.length === 4, 'control: the built-in permission sets are intact');

  assert.notDeepEqual(en, de, 'German permission labels must differ from English');
  assert.notDeepEqual(en, tr, 'Turkish permission labels must differ from English');
});

test('a relative adapter command resolves from the daemon cwd before spawning in a project', (t) => {
  // realpath: macOS tmpdir() is under /var, a link to /private/var, and resolve() from the cwd yields the latter.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sd-adapter-cwd-')));
  const project = join(dir, 'project');
  mkdirSync(project, { recursive: true });
  const fake = join(dir, 'fake-agent');
  writeFileSync(fake, '#!/bin/sh\nprintf ran > "$MARKER"\nexit 0\n');
  chmodSync(fake, 0o755);
  writeFileSync(
    ADAPTERS_FILE,
    JSON.stringify([
      { id: 'absolute-agent', terminal: { command: fake } },
      { id: 'relative-agent', terminal: { command: './fake-agent' } },
    ]),
  );
  const before = process.cwd();
  t.after(() => {
    process.chdir(before);
    rmSync(dir, { recursive: true, force: true });
  });
  process.chdir(dir);

  const host = {} as any;
  const config = { adapter: 'custom', permission: 'default', model: null, effort: null } as any;
  const runAgent = (id: string, marker: string) => {
    const agent: any = getAdapter(id)!.create('terminal', host, config, '');
    const result = spawnSync(agent.launch.cmd, agent.launch.args, { cwd: project, env: { ...process.env, MARKER: marker }, encoding: 'utf8' });
    return { cmd: agent.launch.cmd as string, result };
  };

  const control = runAgent('absolute-agent', join(dir, 'absolute-ran'));
  assert.equal(control.result.status, 0, `control: absolute adapter runs from project cwd (${control.result.error?.message ?? control.result.stderr})`);

  const target = runAgent('relative-agent', join(dir, 'relative-ran'));
  assert.equal(target.result.status, 0, `relative adapter command must run from project cwd (${target.result.error?.message ?? target.result.stderr})`);
  assert.equal(target.cmd, fake, 'resolveBin must return an absolute path for an explicit relative command');
});

test('every model placeholder in a custom terminal adapter argument is replaced literally', () => {
  writeFileSync(
    ADAPTERS_FILE,
    JSON.stringify([
      {
        id: 'model-template',
        terminal: { command: '/bin/sh', args: ['--model={model}', '--head={model}--tail={model}', '--plain'] },
      },
    ]),
  );
  try {
    const host = {} as any;
    const launchArgs = (model: string | null): string[] =>
      (getAdapter('model-template')!.create('terminal', host, { adapter: 'custom', permission: 'default', model, effort: null } as any, '/bin/sh') as any).launch.args;
    assert.deepEqual(launchArgs('MODEL-X'), ['--model=MODEL-X', '--head=MODEL-X--tail=MODEL-X', '--plain']);
    assert.deepEqual(launchArgs('MODEL$&X'), ['--model=MODEL$&X', '--head=MODEL$&X--tail=MODEL$&X', '--plain'], 'a model id must be inserted literally');
    assert.deepEqual(launchArgs(null), ['--plain'], 'control: args needing a model are dropped when none is set');
  } finally {
    writeFileSync(ADAPTERS_FILE, '[]');
  }
});

test('malformed custom ACP args do not reach the agent', () => {
  const control = JSON.stringify([{ id: 'acp-control', acp: { command: '/bin/sh', args: ['-c', 'echo ok'] }, models: [] }]);
  writeFileSync(ADAPTERS_FILE, control);
  const host = {} as any;
  const config = { adapter: 'acp-control', model: null, effort: null, permission: 'auto' };
  const good = getAdapter('acp-control')!.create('chat', host, config, '/bin/sh') as any;
  assert.deepEqual(good.args, ['-c', 'echo ok'], 'control: valid ACP args are preserved');

  writeFileSync(ADAPTERS_FILE, JSON.stringify([{ id: 'acp-bad-args', acp: { command: '/bin/sh', args: [null, 7, '-c'] }, models: [] }]));
  const agent = getAdapter('acp-bad-args')!.create('chat', host, { ...config, adapter: 'acp-bad-args' }, '/bin/sh') as any;
  assert.ok(agent.args.every((a: unknown) => typeof a === 'string'), 'only string args can be spawned');
  assert.deepEqual(agent.args, ['-c'], 'malformed entries are dropped without changing valid ones');
});
