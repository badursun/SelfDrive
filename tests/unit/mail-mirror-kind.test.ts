import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const root = mkdtempSync(join(tmpdir(), 'sd-mail-kind-'));
const saved = { HOME: process.env.HOME, SELFDRIVE_HOME: process.env.SELFDRIVE_HOME, SELFDRIVE_PORT: process.env.SELFDRIVE_PORT };
process.env.HOME = root;
process.env.SELFDRIVE_HOME = join(root, 'home');
process.env.SELFDRIVE_PORT = '4391';
mkdirSync(process.env.SELFDRIVE_HOME, { recursive: true });

const mail = await import('../../server/mail.ts');

after(() => {
  rmSync(root, { recursive: true, force: true });
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const makeThread = (id: string) => ({
  id,
  projectId: 'mail-project',
  peerId: 'mail-peer',
  subject: 'mirror test',
  status: 'open' as const,
  waitingOn: null,
  openedNode: 'mail-peer',
  openedName: 'Peer',
  openedRole: 'manager' as const,
  branch: null,
  createdAt: 1,
  updatedAt: 1,
  closedAt: null,
  closedBy: null,
});

const makeItem = (id: string, threadId: string, kind: string, ts: number) => ({
  id,
  threadId,
  fromNode: 'mail-peer',
  fromName: 'Peer',
  fromRole: 'manager',
  toRole: null,
  kind,
  text: `item ${id}`,
  ts,
});

// The mirror body arrives as JSON from another daemon, so the boundary really does carry untyped strings.
const mirrorItems = (items: ReturnType<typeof makeItem>[]) => JSON.parse(JSON.stringify(items));

test('mirrored mail keeps declared kinds and normalizes unknown kinds', () => {
  const validThread = makeThread('valid-kind-thread');
  mail.receive('mail-project', 'mail-peer', validThread, mirrorItems([makeItem('valid-kind-item', validThread.id, 'request', 2)]));
  assert.equal(mail.thread(validThread.id)?.items[0]?.kind, 'request', 'control: a declared kind is preserved');

  const eventThread = makeThread('event-kind-thread');
  mail.receive('mail-project', 'mail-peer', eventThread, mirrorItems([makeItem('event-kind-item', eventThread.id, 'event', 2)]));
  assert.equal(mail.thread(eventThread.id)?.items[0]?.kind, 'event', 'control: a system event kind is preserved');

  const invalidThread = makeThread('invalid-kind-thread');
  mail.receive('mail-project', 'mail-peer', invalidThread, mirrorItems([makeItem('invalid-kind-item', invalidThread.id, 'surprise', 2)]));
  const stored = mail.thread(invalidThread.id)?.items[0]?.kind;
  assert.equal(stored, 'message', 'FAIL: an undeclared mirrored kind was persisted; the UI and Item.kind contract require a declared MailKind');
});
