import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'sd-telegram-stale-'));
process.env.SELFDRIVE_HOME = join(home, 'data');
process.env.SELFDRIVE_PORT = '4393';

// A fake Bot API for two bots, with Telegram's delivery rule: an update stays until a getUpdates offset above its
// id confirms it. One sendMessage can be held, to stop the polling loop inside an update's handler.
const A = '111111:' + 'a'.repeat(35);
const B = '222222:' + 'b'.repeat(35);
const BOTS: Record<string, number> = { [A]: 1, [B]: 2 };
const queues: Record<string, any[]> = { [A]: [], [B]: [] };
const offsets: Record<string, number[]> = { [A]: [], [B]: [] };
const helps: Record<string, number> = { [A]: 0, [B]: 0 };
const gate = () => {
  let open!: () => void;
  return { done: new Promise<void>((r) => (open = r)), open: () => open() };
};
let hold: { token: string; arrived: ReturnType<typeof gate>; release: ReturnType<typeof gate> } | null = null;
let nextMsg = 100;
const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', async () => {
    const [, token, method] = req.url!.match(/^\/bot([^/]+)\/(\w+)$/) ?? [];
    const body = raw ? JSON.parse(raw) : {};
    const reply = (result: unknown) => res.end(JSON.stringify({ ok: true, result }));
    if (!(token in BOTS)) return res.end(JSON.stringify({ ok: false, error_code: 401, description: 'Unauthorized' }));
    if (method === 'getMe') return reply({ id: BOTS[token], username: `bot${BOTS[token]}`, first_name: 'Bot' });
    if (method === 'getUpdates') {
      const offset = body.offset ?? 0;
      offsets[token].push(offset);
      queues[token] = queues[token].filter((u) => u.update_id >= offset);
      const give = () => reply(queues[token].filter((u) => u.update_id >= offset));
      if (queues[token].length) return give();
      const timer = setTimeout(give, 100);
      res.on('close', () => clearTimeout(timer));
      return;
    }
    if (method === 'sendMessage' && String(body.text).includes('<b>SelfDrive</b>')) helps[token]++;
    if (method === 'sendMessage' && hold?.token === token) {
      const h = hold;
      hold = null;
      h.arrived.open();
      await h.release.done;
    }
    reply(method === 'sendMessage' ? { message_id: nextMsg++ } : true);
  });
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
process.env.SELFDRIVE_TELEGRAM_API = `http://127.0.0.1:${(server.address() as any).port}`;

const tg = await import('../../server/telegram.ts');
after(() => {
  tg.removeBot();
  server.closeAllConnections();
  server.close();
  rmSync(home, { recursive: true, force: true });
});

const USER = { id: 7001, first_name: 'Owner' };
const msg = (update_id: number, text: string) => ({ update_id, message: { message_id: update_id, from: USER, chat: { id: USER.id, type: 'private' }, text } });
async function until(what: string, ok: () => boolean, tries = 100) {
  for (let i = 0; i < tries; i++) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  assert.fail(`timed out waiting for: ${what}`);
}
async function pair(token: string, id: number) {
  const code = tg.newPairCode().pair!.code;
  queues[token].push(msg(id, `/start ${code}`));
  await until('paired', () => !!tg.view().owner);
  await until('pairing handled', () => offsets[token].includes(id + 1) && queues[token].length === 0);
}
/** Holds the reply to update `first` (the loop waits inside its handler) with `first + 1` behind it, restarts, releases. */
async function restartMidBatch(token: string, first: number, restart: () => unknown) {
  const h = { token, arrived: gate(), release: gate() };
  hold = h;
  queues[token].push(msg(first, '/yardim'), msg(first + 1, '/yardim'));
  await h.arrived.done;
  await restart();
  h.release.open();
}

test('a polling loop stopped mid-batch leaves the next bot its own updates', async () => {
  // The old loop went on through its fetched batch and wrote the old bot's update offset into the new bot's store;
  // the new bot then polled with that offset and Telegram dropped all its lower updates, /start pairing included.
  await tg.setToken(A);
  await pair(A, 1000);
  await restartMidBatch(A, 1001, () => tg.setToken(B));
  await until('the new bot polls a few times', () => offsets[B].length >= 3);
  assert.ok(offsets[B].every((o) => o < 1000), `bot B polled with ${offsets[B].join(',')}`);
  await pair(B, 5);
});

test('polling restarted for the same bot handles the unread update exactly once', async () => {
  helps[B] = 0;
  await restartMidBatch(B, 10, () => tg.setToken(B));
  await until('both updates answered', () => helps[B] >= 2);
  await until('the batch is confirmed', () => offsets[B].includes(12) && queues[B].length === 0);
  assert.equal(helps[B], 2);
});
