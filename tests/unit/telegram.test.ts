import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'sd-telegram-'));
process.env.SELFDRIVE_HOME = join(home, 'data');
process.env.SELFDRIVE_PORT = '4392';

// A fake Bot API: hands out queued updates and records what the bot sends.
const TOKEN = '123456:' + 'x'.repeat(35);
const updates: any[] = [];
const sent: { method: string; body: any }[] = [];
let nextUpdate = 1;
let nextMsg = 100;
const waiters: (() => void)[] = [];
const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    // file downloads: /file/bot<token>/<path>
    if (req.url!.startsWith(`/file/bot${TOKEN}/`)) return res.end(Buffer.from('PNGDATA'));
    const [, token, method] = req.url!.match(/^\/bot([^/]+)\/(\w+)$/) ?? [];
    const multipart = String(req.headers['content-type']).startsWith('multipart/');
    const body = multipart ? { multipart: raw } : raw ? JSON.parse(raw) : {};
    const reply = (result: unknown) => res.end(JSON.stringify({ ok: true, result }));
    if (token !== TOKEN) return res.end(JSON.stringify({ ok: false, error_code: 401, description: 'Unauthorized' }));
    if (method === 'getMe') return reply({ id: 42, username: 'sd_test_bot', first_name: 'SD' });
    if (method === 'getUpdates') {
      const give = () => reply(updates.splice(0).filter((u) => u.update_id >= (body.offset ?? 0)));
      if (updates.length) return give();
      // a long poll that its client gave up on (the bot restarted polling) must not swallow updates
      const w = () => (clearTimeout(timer), give());
      const timer = setTimeout(() => (waiters.splice(waiters.indexOf(w) >>> 0, 1), give()), 300);
      waiters.push(w);
      res.on('close', () => {
        clearTimeout(timer);
        const i = waiters.indexOf(w);
        if (i >= 0) waiters.splice(i, 1);
      });
      return;
    }
    if (method === 'getFile') return reply({ file_id: body.file_id, file_size: 7, file_path: 'photos/file_1.jpg' });
    sent.push({ method, body });
    reply(method === 'sendMessage' ? { message_id: nextMsg++ } : true);
  });
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
process.env.SELFDRIVE_TELEGRAM_API = `http://127.0.0.1:${(server.address() as any).port}`;

const db = await import('../../server/db.ts');
const { runtime, disposeAll } = await import('../../server/orchestrator.ts');
const tg = await import('../../server/telegram.ts');
db.globalSettings.set({ ...db.globalSettings.get(), uiLanguage: 'tr' }); // the bot speaks the interface language; the checks below read Turkish

const OWNER = { id: 7001, first_name: 'Owner' };
const STRANGER = { id: 9999, first_name: 'Someone' };
const push = (u: any) => {
  updates.push({ update_id: nextUpdate++, ...u });
  waiters.splice(0).forEach((w) => w());
};
const say = (from: any, text: string, extra: any = {}) => push({ message: { message_id: nextMsg++, from, chat: { id: from.id, type: 'private' }, text, ...extra } });
const press = (from: any, data: string) => push({ callback_query: { id: String(nextUpdate), from, data, message: { message_id: 1, chat: { id: from.id, type: 'private' } } } });
const texts = () => sent.filter((s) => s.method === 'sendMessage');
async function until(what: string, ok: () => boolean, tries = 100) {
  for (let i = 0; i < tries; i++) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  assert.fail(`timed out waiting for: ${what}\n${JSON.stringify(sent.map((s) => [s.method, String(s.body.text ?? "").slice(0, 80), s.body.reply_markup ? 1 : 0]))}`);
}

const settings = () => ({
  heartbeatMin: 0,
  autopilot: false,
  fullAuto: false,
  maxAutoWakes: 0,
  agents: {
    manager: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
    developer: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
    auditor: { adapter: 'codex', model: null, effort: null, permission: 'auto' },
  },
  instructions: { manager: '', developer: '', auditor: '' },
  auditor: false,
  doneChecks: [],
  skills: [],
  wipLimit: 1,
  phaseAdvance: 'ask' as const,
});

after(async () => {
  tg.stopTelegram();
  await disposeAll();
  server.close();
});

test('pairing, strangers, project choice, messages to the manager and answering a question', async () => {
  const p = db.projects.create('Phone Project', join(home, 'proj'), settings());
  db.tasks.create(p.id, { title: 'Wire the bot', description: '- [ ] works', status: 'in_progress' }, 'user');
  const rt = runtime(p.id);
  (rt as any).pump = async () => {}; // no real agent: messages stay queued for the manager

  await assert.rejects(() => tg.setToken('nonsense'), /token/);
  const v = await tg.setToken(TOKEN);
  assert.equal(v.bot?.username, 'sd_test_bot');
  tg.startTelegram();
  const { pair } = tg.newPairCode();
  assert.ok(pair?.code);

  // a wrong code does nothing and gets no answer
  say(STRANGER, '/start wrongcode');
  say(OWNER, `/start ${pair!.code}`);
  await until('pairing message', () => texts().some((s) => s.body.chat_id === OWNER.id));
  assert.equal(tg.view().owner?.name, 'Owner');
  assert.ok(!texts().some((s) => s.body.chat_id === STRANGER.id), 'a stranger never gets an answer');

  // the same stranger later: ignored entirely
  const before = sent.length;
  say(STRANGER, '/projeler');
  say(STRANGER, 'hello manager');
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(sent.length, before);
  assert.equal(db.messages.pending(p.id, 'manager').length, 0);

  // pick the project from the buttons, then write
  const picker = texts().find((s) => s.body.reply_markup?.inline_keyboard?.flat().some((b: any) => b.callback_data === `p:${p.id}`));
  assert.ok(picker, 'the project list comes as buttons');
  press(OWNER, `p:${p.id}`);
  await until('status card', () => texts().some((s) => String(s.body.text).includes('Phone Project') && s.body.parse_mode === 'HTML'));
  say(OWNER, 'how is it going?');
  await until('message reaches the manager', () => db.messages.pending(p.id, 'manager').some((m) => m.text === 'how is it going?' && m.sender === 'user'));

  // a question on the user's list arrives with buttons; pressing one answers it
  const a = rt.requestUser('manager', 'two ways', 'Which database?', ['SQLite', 'Postgres']);
  await until('question sent', () => texts().some((s) => String(s.body.text).includes('Which database?')));
  const q = texts().find((s) => String(s.body.text).includes('Which database?'))!;
  assert.deepEqual(q.body.reply_markup.inline_keyboard.flat().map((b: any) => b.text), ['SQLite', 'Postgres']);
  press(OWNER, `a:${a.id}:1`);
  await until('answered', () => db.attention.get(a.id)?.status === 'answered');
  assert.equal(db.attention.get(a.id)?.answer, 'Postgres');

  // a free-text reply to a question message answers it too
  const b = rt.requestUser('manager', 'naming', 'Project name?', []);
  await until('second question sent', () => texts().some((s) => String(s.body.text).includes('Project name?')));
  await new Promise((r) => setTimeout(r, 50));
  const stored = JSON.parse((await import('node:fs')).readFileSync(join(process.env.SELFDRIVE_HOME!, 'telegram.json'), 'utf8'));
  const askMsg = stored.asks.find((x: any) => x.att === b.id).msg;
  say(OWNER, 'Orbit', { reply_to_message: { message_id: askMsg } });
  await until('answered by reply', () => db.attention.get(b.id)?.status === 'answered');
  assert.equal(db.attention.get(b.id)?.answer, 'Orbit');

  // the token never leaves through the view
  assert.ok(!JSON.stringify(tg.view()).includes(TOKEN));
});

test("the manager's reply to a phone message goes back once its turn ends; earlier text does not", async () => {
  const { bus } = await import('../../server/bus.ts');
  const p = db.projects.list().find((x) => x.name === 'Phone Project')!;
  const status = (state: string) => bus.send({ type: 'agent', projectId: p.id, status: { ...runtime(p.id).status('manager'), state } as any });
  const chat = (item: any) => bus.send({ type: 'chat', projectId: p.id, item: { role: 'manager', ts: Date.now(), ...item } });
  say(OWNER, 'ship it?');
  await until('queued', () => db.messages.pending(p.id, 'manager').some((m) => m.text === 'ship it?'));
  const msg = db.messages.pending(p.id, 'manager').find((m) => m.text === 'ship it?')!;
  status('working');
  chat({ id: 'a-old', kind: 'agent', text: 'text from the turn that was already running' });
  chat({ id: `msg-${msg.id}`, kind: 'user', from: 'user', status: 'delivered', text: 'ship it?' });
  chat({ id: 'a-1', kind: 'agent', text: 'Looking at the board.' });
  chat({ id: 'a-1', kind: 'agent', text: 'Looking at the board now.' }); // streamed again: last text wins
  chat({ id: 'a-2', kind: 'agent', text: 'Yes, two tasks left.' });
  const n = texts().length;
  status('idle');
  await until('reply sent', () => texts().length > n);
  const reply = String(texts().at(-1)!.body.text);
  assert.match(reply, /Phone Project/);
  assert.match(reply, /Looking at the board now\.\n\nYes, two tasks left\./);
  assert.doesNotMatch(reply, /already running/);
  assert.ok(sent.some((x) => x.method === 'sendChatAction' && x.body.action === 'typing'), 'the phone shows typing while the manager works');
  // the window is closed: later manager text stays on the screen only
  chat({ id: 'a-3', kind: 'agent', text: 'autopilot chatter' });
  status('idle');
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(!texts().some((s) => String(s.body.text).includes('autopilot chatter')));
});

test('a turn that ends without text still answers the phone, naming the steps it ran', async () => {
  const { bus } = await import('../../server/bus.ts');
  const p = db.projects.list().find((x) => x.name === 'Phone Project')!;
  const status = (state: string) => bus.send({ type: 'agent', projectId: p.id, status: { ...runtime(p.id).status('manager'), state } as any });
  const chat = (item: any) => bus.send({ type: 'chat', projectId: p.id, item: { role: 'manager', ts: Date.now(), ...item } });
  say(OWNER, 'dispatch the next task');
  await until('queued', () => db.messages.pending(p.id, 'manager').some((m) => m.text === 'dispatch the next task'));
  const msg = db.messages.pending(p.id, 'manager').find((m) => m.text === 'dispatch the next task')!;
  // idle before delivery (the agent is still starting): no answer yet
  status('idle');
  chat({ id: `msg-${msg.id}`, kind: 'user', from: 'user', status: 'delivered', text: msg.text });
  status('idle'); // a blip right after delivery, before the turn started: still waiting
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(!texts().some((s) => String(s.body.text).includes('yazılı bir cevap')));
  status('working');
  chat({ id: 'tool-1', kind: 'tool', title: 'mcp__selfdrive__dispatch_task', status: 'running', text: '{}' });
  chat({ id: 'tool-1', kind: 'tool', title: 'mcp__selfdrive__dispatch_task', status: 'ok', text: 'done' });
  status('idle');
  await until('no-text answer', () => texts().some((s) => String(s.body.text).includes('yazılı bir cevap')));
  assert.match(String(texts().at(-1)!.body.text), /1 adım/);
});

test('a photo from the phone reaches the manager as a stored file it can open', async () => {
  const p = db.projects.list().find((x) => x.name === 'Phone Project')!;
  push({ message: { message_id: nextMsg++, from: OWNER, chat: { id: OWNER.id, type: 'private' }, caption: 'this screen is broken', photo: [{ file_id: 'small' }, { file_id: 'big' }] } });
  await until('photo delivered', () => db.messages.pending(p.id, 'manager').some((m) => m.text.startsWith('this screen is broken')));
  const m = db.messages.pending(p.id, 'manager').find((x) => x.text.startsWith('this screen is broken'))!;
  const { splitAttachments } = await import('../../server/files.ts');
  const { readFileSync } = await import('node:fs');
  const parts = splitAttachments(m.text);
  assert.equal(parts.text, 'this screen is broken');
  assert.equal(parts.files.length, 1);
  const path = m.text.match(/^- (\/.+?) \(/m)![1];
  assert.equal(readFileSync(path, 'utf8'), 'PNGDATA');
  assert.match(path, /\.jpg$/, 'the extension comes from Telegram');
});

test('share_file: the file reaches the phone; secrets and outside paths are refused', async () => {
  const { writeFileSync, mkdirSync } = await import('node:fs');
  const files = await import('../../server/files.ts');
  const p = db.projects.list().find((x) => x.name === 'Phone Project')!;
  mkdirSync(p.path, { recursive: true });
  writeFileSync(join(p.path, 'report.txt'), 'all green');
  writeFileSync(join(p.path, '.env'), 'SECRET=1');
  writeFileSync(join(home, 'outside.txt'), 'nope');
  assert.throws(() => files.shareFromDisk(p.id, p.path, '.env'), /secret/);
  assert.throws(() => files.shareFromDisk(p.id, p.path, join(home, 'outside.txt')), /inside the project/);
  assert.throws(() => files.shareFromDisk(p.id, p.path, '../outside.txt'), /inside the project/);
  const f = files.shareFromDisk(p.id, p.path, 'report.txt');
  assert.equal(await tg.shareToPhone(p.id, f, 'test run'), ' and on their phone');
  const doc = sent.find((x) => x.method === 'sendDocument');
  assert.ok(doc && String(doc.body.multipart).includes('all green') && String(doc.body.multipart).includes('test run'));
});

test('board moves arrive as short lines, one per task', async () => {
  const { bus } = await import('../../server/bus.ts');
  const p = db.projects.list().find((x) => x.name === 'Phone Project')!;
  const task = db.tasks.create(p.id, { title: 'Login page', status: 'in_progress' }, 'user');
  bus.send({ type: 'task', projectId: p.id, task }); // first sight: nothing to say
  const moved = db.tasks.update(task.id, { status: 'review' }, 'developer')!;
  bus.send({ type: 'task', projectId: p.id, task: moved });
  bus.send({ type: 'evidence', projectId: p.id, evidence: { id: 1, projectId: p.id, taskId: task.id, kind: 'verdict', by: 'auditor', data: { verdict: 'pass', summary: 'ok' }, ts: Date.now() } });
  const done = db.tasks.update(task.id, { status: 'done' }, 'auditor')!;
  bus.send({ type: 'task', projectId: p.id, task: done });
  await until('board line', () => texts().some((x) => String(x.body.text).includes('Login page')), 250);
  const msg = String(texts().find((x) => String(x.body.text).includes('Login page'))!.body.text);
  assert.match(msg, new RegExp(`#${task.id} Login page\\nTamamlandı, incelemeye geçti · İncelendi: kabul edildi · Onaylandı, kapandı`));
  assert.doesNotMatch(msg, /[\u{1F300}-\u{1FAFF}]/u, 'no emoji');
});

test('Mini App sign-in: only fresh launch data signed for the paired account', async () => {
  const { createHmac } = await import('node:crypto');
  const sign = (fields: Record<string, string>, token = TOKEN) => {
    const check = Object.entries(fields).map(([k, v]) => `${k}=${v}`).sort().join('\n');
    const secret = createHmac('sha256', 'WebAppData').update(token).digest();
    return new URLSearchParams({ ...fields, hash: createHmac('sha256', secret).update(check).digest('hex') }).toString();
  };
  const now = String(Math.floor(Date.now() / 1000));
  const owner = JSON.stringify({ id: OWNER.id, first_name: 'Owner' });
  await assert.rejects(() => tg.setWebAppUrl('http://insecure.example'), /https/);
  assert.equal(tg.verifyInitData(sign({ auth_date: now, user: owner })), false, 'no Mini App address set: no sign-in');
  await tg.setWebAppUrl('https://mac.example.ts.net/');
  assert.equal(tg.view().webAppUrl, 'https://mac.example.ts.net');
  assert.ok(sent.some((x) => x.method === 'setChatMenuButton' && x.body.menu_button.web_app?.url === 'https://mac.example.ts.net'));
  assert.equal(tg.verifyInitData(sign({ auth_date: now, user: owner, query_id: 'q1' })), true);
  const good = new URLSearchParams(sign({ auth_date: now, user: owner }));
  good.set('user', JSON.stringify({ id: STRANGER.id }));
  assert.equal(tg.verifyInitData(good.toString()), false, 'tampered data');
  assert.equal(tg.verifyInitData(sign({ auth_date: now, user: JSON.stringify({ id: STRANGER.id }) })), false, 'another account');
  assert.equal(tg.verifyInitData(sign({ auth_date: String(Number(now) - 2 * 86400), user: owner })), false, 'too old');
  assert.equal(tg.verifyInitData(sign({ auth_date: now, user: owner }, '999:' + 'y'.repeat(35))), false, 'another bot');
  await tg.setWebAppUrl(null);
  assert.ok(sent.some((x) => x.method === 'setChatMenuButton' && x.body.menu_button.type === 'commands'));
});
