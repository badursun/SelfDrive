import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import * as auth from '../../server/auth.ts';
import { createDoc, linkDoc, readDoc, writeDoc } from '../../server/projectDocs.ts';

const dir = (p: string) => mkdtempSync(join(tmpdir(), p));
const req = (headers: Record<string, string>) => ({ headers, socket: { remoteAddress: '127.0.0.1' } }) as unknown as IncomingMessage;

test('a malformed cookie is ignored, not thrown (it runs inside the websocket upgrade)', () => {
  assert.doesNotThrow(() => auth.isAuthenticated(req({ cookie: 'x=%; sd_session=%E0%A4%A' })));
  assert.equal(auth.isAuthenticated(req({ cookie: 'x=%' })), false);
});

test('wrong passwords from ever-new addresses still hit the shared brake', () => {
  for (let i = 0; i < 30; i++) auth.recordFailure(`198.51.100.${i}`);
  assert.ok(auth.lockedFor('203.0.113.77') > 0, 'a fresh address is locked too');
});

test('a docs/agents folder that links out of the project is refused', () => {
  const outside = dir('sd-out-');
  const repo = dir('sd-repo-');
  mkdirSync(join(repo, 'docs'));
  symlinkSync(outside, join(repo, 'docs', 'agents'));
  assert.throws(() => createDoc(repo, 'notes', '# hi\n'), /docs\/agents/);
  assert.equal(existsSync(join(outside, 'notes.md')), false);
  assert.equal(existsSync(join(outside, 'index.json')), false);
});

test('a dangling link inside docs/agents is not written through', () => {
  const outside = dir('sd-out-');
  const repo = dir('sd-repo-');
  mkdirSync(join(repo, 'docs', 'agents'), { recursive: true });
  symlinkSync(join(outside, 'planted.md'), join(repo, 'docs', 'agents', 'notes.md'));
  createDoc(repo, 'notes', '# hi\n'); // takes the next free name instead
  assert.equal(existsSync(join(outside, 'planted.md')), false);
  assert.ok(existsSync(join(repo, 'docs', 'agents', 'notes-2.md')));
});

test('a CLAUDE.md that links elsewhere (e.g. a shell rc file) is left alone', () => {
  const outside = dir('sd-out-');
  const rc = join(outside, 'zshrc');
  writeFileSync(rc, 'export A=1\n');
  const repo = dir('sd-repo-');
  symlinkSync(rc, join(repo, 'CLAUDE.md'));
  createDoc(repo, 'notes', '# $(touch /tmp/x)\n');
  assert.equal(readFileSync(rc, 'utf8'), 'export A=1\n');
});

test('a manifest that lists .git/config or a hidden file cannot get it written', () => {
  const repo = dir('sd-repo-');
  mkdirSync(join(repo, '.git'));
  writeFileSync(join(repo, '.git', 'config'), '[core]\n');
  mkdirSync(join(repo, 'docs', 'agents'), { recursive: true });
  const docs = ['.git/config', '.claude/settings.json', 'CLAUDE.md'].map((path) => ({ path, title: 'x', when: '', mandatory: false }));
  writeFileSync(join(repo, 'docs', 'agents', 'index.json'), JSON.stringify({ docs }));
  for (const d of docs) assert.throws(() => writeDoc(repo, d.path, 'evil'));
  assert.equal(readFileSync(join(repo, '.git', 'config'), 'utf8'), '[core]\n');
});

test('hidden repo files cannot be linked or read as project documents', () => {
  const repo = dir('sd-repo-');
  mkdirSync(join(repo, '.git'));
  writeFileSync(join(repo, '.git', 'config'), '[core]\n\tsecret = hidden\n');
  mkdirSync(join(repo, 'docs'), { recursive: true });
  writeFileSync(join(repo, 'docs', 'architecture.md'), '# Architecture\npublic\n');

  assert.equal(linkDoc(repo, 'docs/architecture.md'), 'docs/architecture.md', 'control: normal repo file');
  assert.match(readDoc(repo, 'docs/architecture.md'), /public/, 'control: normal document is readable');

  assert.throws(() => linkDoc(repo, '.git/config'), /gizli|hidden/i, 'hidden file must not be linkable');

  // Even a planted manifest entry must not turn a hidden file into a readable document.
  mkdirSync(join(repo, 'docs', 'agents'), { recursive: true });
  writeFileSync(join(repo, 'docs', 'agents', 'index.json'), JSON.stringify({ docs: [{ path: '.git/config', title: 'x', when: '', mandatory: false }] }));
  assert.throws(() => readDoc(repo, '.git/config'), /gizli|hidden/i, 'hidden file must not be readable');

  // A visible link to a hidden file is still a hidden file, not a document.
  symlinkSync(join(repo, '.git', 'config'), join(repo, 'docs', 'agents', 'leak.md'));
  assert.throws(() => linkDoc(repo, 'docs/agents/leak.md'), /gizli|hidden/i, 'hidden symlink target must not be linkable');
});

test('first-run setup needs the one-time code from the data folder', async () => {
  const { setupCode, checkSetupCode, isConfigured } = auth;
  assert.equal(isConfigured(), false);
  const code = setupCode()!;
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(setupCode(), code, 'stable until used');
  assert.equal(checkSetupCode(''), false);
  assert.equal(checkSetupCode('AAAA-BBBB'), false);
  assert.equal(checkSetupCode(code.toLowerCase().replace('-', ' ')), true);
});

test('a password too long to verify is refused at setup', async () => {
  const short = 'correct horse battery staple';
  try {
    auth.setPassword(short);
    assert.equal(await auth.verifyPassword(short), true, 'control: a normal password works');
    const long = 'x'.repeat(1025);
    assert.throws(() => auth.setPassword(long), /parola|password/i);
    assert.equal(await auth.verifyPassword(long), false, 'a refused password must not be stored');
    assert.equal(await auth.verifyPassword(short), true, 'the previous password still works');
  } finally {
    auth.clearPassword();
  }
});

test('full-auto does not lift a read-only role: escalations are refused, reading is allowed', async () => {
  const { AgentRuntime } = await import('../../server/agents/base.ts');
  class Probe extends (AgentRuntime as any) {
    canSteer = false;
    transport = 'test';
  }
  const events: string[] = [];
  const agent = (livePermission: string) =>
    new (Probe as any)({ role: 'auditor', autoApprove: true, livePermission, onEvent: (_t: string, x: string) => events.push(x), onStatus() {} }, {});
  const ask = (readOnlySafe = false) => ({
    id: 'x',
    role: 'auditor',
    title: 'Write file',
    detail: '',
    source: 'permission',
    autoOption: 'allow',
    readOnlySafe,
    options: [
      { id: 'allow', label: 'Allow', kind: 'allow' },
      { id: 'deny', label: 'Deny', kind: 'deny' },
    ],
  });
  assert.equal(await agent('read-only').addApproval(ask()), 'deny');
  assert.equal(await agent('plan').addApproval(ask()), 'deny');
  assert.equal(await agent('plan').addApproval(ask(true)), 'allow');
  assert.equal(await agent('workspace-write').addApproval(ask()), 'allow');
});

test('full-auto refuses read-only escalation even when only allow options are offered', async () => {
  const { AgentRuntime } = await import('../../server/agents/base.ts');
  class Probe extends (AgentRuntime as any) {
    canSteer = false;
    transport = 'test';
  }
  const events: string[] = [];
  const agent = new (Probe as any)(
    { role: 'auditor', autoApprove: true, livePermission: 'read-only', onEvent: (_t: string, x: string) => events.push(x), onStatus() {} },
    {},
  );
  let choice: string | undefined;
  let refusedByError = false;
  try {
    choice = await agent.addApproval({
      id: 'x',
      role: 'auditor',
      title: 'Write outside the sandbox',
      detail: '',
      source: 'permission',
      autoOption: 'allow',
      readOnlySafe: false,
      options: [
        { id: 'allow_once', label: 'Allow once', kind: 'allow' },
        { id: 'allow_always', label: 'Always allow', kind: 'allow' },
      ],
    });
  } catch {
    refusedByError = true;
  }
  assert.ok(refusedByError || choice !== 'allow', 'an allow-only option set must not grant a read-only role');
  assert.ok(events.some((e) => /refused/i.test(e)), 'the refusal must be visible in the event log');
});

test('delayed full-auto does not lift a pending read-only approval', async () => {
  const { AgentRuntime } = await import('../../server/agents/base.ts');
  class Probe extends (AgentRuntime as any) {
    canSteer = false;
    transport = 'test';
  }
  const pendingAgent = () => {
    const events: string[] = [];
    const host = {
      role: 'auditor',
      autoApprove: false,
      livePermission: 'read-only',
      onEvent: (_t: string, x: string) => events.push(x),
      onStatus() {},
    };
    return { agent: new (Probe as any)(host, {}), host, events };
  };
  const ask = (overrides: Record<string, unknown> = {}) => ({
    id: 'x',
    role: 'auditor',
    title: 'Write file',
    detail: '',
    source: 'permission',
    autoOption: 'allow',
    readOnlySafe: false,
    options: [
      { id: 'allow', label: 'Allow', kind: 'allow' },
      { id: 'deny', label: 'Deny', kind: 'deny' },
    ],
    ...overrides,
  });
  const settle = async (overrides: Record<string, unknown> = {}) => {
    const { agent, host, events } = pendingAgent();
    let answer: string | undefined;
    let error: unknown = null;
    const done = agent.addApproval(ask(overrides)).then((v: string) => (answer = v), (e: unknown) => (error = e));
    await Promise.resolve();
    host.autoApprove = true;
    agent.autoResolveAll();
    await done;
    return { answer, error, events };
  };

  const safe = await settle({ readOnlySafe: true });
  assert.equal(safe.answer, 'allow', `control: safe read-only work: ${safe.answer}`);
  const question = await settle({ source: 'question' });
  assert.equal(question.answer, 'allow', `control: a question is not a permission: ${question.answer}`);

  const target = await settle();
  assert.ok(target.error || target.answer !== 'allow', `pending read-only escalation must not resolve to allow; got ${target.answer}`);
  assert.ok(target.events.some((e) => /refused/i.test(e)), 'the refusal must be visible in the event log');
});

test('an approval can only be resolved with an option that was offered', async () => {
  const { AgentRuntime } = await import('../../server/agents/base.ts');
  class Probe extends (AgentRuntime as any) {
    canSteer = false;
    transport = 'test';
  }
  const host = { role: 'manager', autoApprove: false, livePermission: 'auto', onStatus() {}, onEvent() {} };
  const agent = () => new (Probe as any)(host, {});
  const ask = (id: string) => ({
    id,
    role: 'manager',
    title: 'Run command',
    detail: '',
    source: 'permission',
    autoOption: 'allow',
    readOnlySafe: false,
    options: [
      { id: 'allow', label: 'Allow', kind: 'allow' },
      { id: 'deny', label: 'Deny', kind: 'deny' },
    ],
  });

  const control = agent();
  const valid = control.addApproval(ask('valid'));
  assert.equal(control.resolveApproval('valid', 'deny'), true, 'control: an offered option resolves');
  assert.equal(await valid, 'deny', 'control: the offered option is returned');

  const target = agent();
  let settled = false;
  const pending = target.addApproval(ask('target')).then((v: string) => {
    settled = true;
    return v;
  });
  await Promise.resolve();
  assert.equal(target.resolveApproval('target', 'acceptForSession'), false, 'an unoffered option must be refused');
  assert.equal(settled, false, 'an unoffered option must not settle the approval');
  assert.equal(target.approvals.size, 1, 'an unoffered option must leave the approval pending');
  assert.equal(target.resolveApproval('target', 'deny'), true, 'the offered option still resolves afterwards');
  assert.equal(await pending, 'deny');
});

test('overlapping approvals restore the state from before the first one', async () => {
  const { AgentRuntime } = await import('../../server/agents/base.ts');
  class Probe extends (AgentRuntime as any) {
    canSteer = false;
    transport = 'test';
  }
  const host = { role: 'manager', autoApprove: false, livePermission: 'auto', onStatus() {}, onEvent() {} };
  const agent = () => new (Probe as any)(host, {});
  const ask = (id: string) => ({
    id,
    role: 'manager',
    title: 'Run command',
    detail: '',
    source: 'permission',
    autoOption: 'allow',
    readOnlySafe: false,
    options: [
      { id: 'allow', label: 'Allow', kind: 'allow' },
      { id: 'deny', label: 'Deny', kind: 'deny' },
    ],
  });

  const control = agent();
  (control as any).setState('idle', null);
  const only = control.addApproval(ask('only'));
  assert.equal(control.state, 'waiting', 'control: an open approval waits');
  assert.equal(control.resolveApproval('only', 'allow'), true);
  assert.equal(await only, 'allow');
  assert.equal(control.state, 'idle', 'control: one approval restores the pre-approval state');

  const target = agent();
  (target as any).setState('idle', null);
  const first = target.addApproval(ask('first'));
  const second = target.addApproval(ask('second'));
  assert.equal(target.approvals.size, 2, 'setup: both approvals are open');
  assert.equal(target.resolveApproval('first', 'allow'), true);
  assert.equal(target.state, 'waiting', 'setup: the second approval is still open');
  assert.equal(target.resolveApproval('second', 'allow'), true);
  await Promise.all([first, second]);
  assert.equal(target.state, 'idle', 'the last overlapping approval must restore the state from before the first');
});
