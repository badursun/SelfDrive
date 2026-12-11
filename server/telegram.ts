import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bus } from './bus.ts';
import { DATA_DIR, PORT } from './config.ts';
import { tailscale, tailscaleRun } from './mesh.ts';
import * as db from './db.ts';
import { t } from './i18n.ts';
import { roleLabel, runtime } from './orchestrator.ts';
import { esc, htmlToText, mdToHtml } from './tgFormat.ts';
import { attachBlock, saveFile, MAX_FILE, type StoredFile } from './files.ts';
import { readFileSync as readFile } from 'node:fs';
import { ROLES, type Attention, type Project, type ServerMessage, type Task, type TaskStatus } from './types.ts';

/**
 * The user's phone line to the managers: a Telegram bot of this machine (Bot API over long polling, no
 * dependency). Telegram lets one process at a time fetch a bot's updates, so each machine has its own bot.
 *
 * - Only the paired Telegram account is served (a one-time code from the UI: /start <code>); everyone else is
 *   ignored without an answer, and only in a private chat.
 * - The user picks a project (/projeler) and writes; the text goes to that project's manager as a user message,
 *   and what the manager writes in the turn that answers it comes back.
 * - Questions on the user's list (request_user, SelfDrive's own alerts) arrive with their options as buttons;
 *   replying to the question message answers it with free text.
 * - The manager can also write on its own (telegram_send), and the morning report arrives here.
 * The token lives in a 0600 file in the data folder, never in the database and never sent back to a browser.
 */

const FILE = join(DATA_DIR, 'telegram.json');
// Tests point this at a local fake of the Bot API.
const API = process.env.SELFDRIVE_TELEGRAM_API || 'https://api.telegram.org';
const MAX_TEXT = 4000; // Telegram's limit is 4096 characters per message
const PAIR_TTL = 15 * 60_000;
const WINDOW_TTL = 30 * 60_000;

interface Store {
  token: string | null;
  enabled: boolean;
  bot: { id: number; username: string; name: string } | null;
  owner: { id: number; name: string } | null;
  pair: { code: string; expires: number } | null;
  offset: number;
  /** The project the user is talking to. */
  current: string | null;
  /** Question message on the phone -> attention id, so a reply to it answers the question (latest 200). */
  asks: { msg: number; att: number }[];
  /** Board moves (done, reviewed, accepted) as short lines. */
  taskEvents: boolean;
  /** The SelfDrive address the Mini App opens (https, e.g. this machine's Tailscale name), or null. */
  webAppUrl: string | null;
}

const EMPTY: Store = { token: null, enabled: true, bot: null, owner: null, pair: null, offset: 0, current: null, asks: [], taskEvents: true, webAppUrl: null };

function load(): Store {
  try {
    return existsSync(FILE) ? { ...EMPTY, ...JSON.parse(readFileSync(FILE, 'utf8')) } : { ...EMPTY };
  } catch {
    return { ...EMPTY };
  }
}

let store = load();
function save() {
  const tmp = `${FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
  renameSync(tmp, FILE);
}

type State = 'off' | 'running' | 'error';
let state: { state: State; error: string | null } = { state: 'off', error: null };
let poller: AbortController | null = null;

// ---------------------------------------------------------------- Bot API

class TgError extends Error {
  constructor(
    public code: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T = any>(method: string, body: Record<string, unknown> = {}, opts: { signal?: AbortSignal; token?: string } = {}): Promise<T> {
  const token = opts.token ?? store.token;
  if (!token) throw new TgError(0, 'no token');
  const res = await fetch(`${API}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: opts.signal ?? AbortSignal.timeout(20_000),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!data.ok) throw new TgError(data.error_code ?? res.status, String(data.description ?? `HTTP ${res.status}`));
  return data.result as T;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function chunks(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > MAX_TEXT) {
    let cut = rest.lastIndexOf('\n', MAX_TEXT);
    if (cut < MAX_TEXT / 2) cut = MAX_TEXT;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, '');
  }
  if (rest.trim()) out.push(rest);
  return out;
}

type Button = { text: string; callback_data?: string; url?: string; web_app?: { url: string } };

// Messages go out one at a time, so they arrive in the order they were written.
let queue: Promise<unknown> = Promise.resolve();
function send(text: string, opts: { html?: boolean; buttons?: Button[][]; replyTo?: number } = {}): Promise<number | null> {
  const owner = store.owner;
  if (!owner || !store.token || !store.enabled) return Promise.resolve(null);
  const job = queue.then(async () => {
    let last: number | null = null;
    const parts = chunks(text);
    for (const [i, part] of parts.entries()) {
      const isLast = i === parts.length - 1;
      const body = (text: string, html: boolean) => ({
        chat_id: owner.id,
        text,
        ...(html ? { parse_mode: 'HTML' } : {}),
        link_preview_options: { is_disabled: true },
        ...(isLast && opts.buttons ? { reply_markup: { inline_keyboard: opts.buttons } } : {}),
        ...(i === 0 && opts.replyTo ? { reply_parameters: { message_id: opts.replyTo, allow_sending_without_reply: true } } : {}),
      });
      const m = await call<{ message_id: number }>('sendMessage', body(part, !!opts.html)).catch((e) => {
        // HTML Telegram cannot parse (a tag cut by a split): the same words as plain text
        if (opts.html && e instanceof TgError && e.code === 400) return call<{ message_id: number }>('sendMessage', body(htmlToText(part), false));
        throw e;
      });
      last = m.message_id;
    }
    return last;
  });
  queue = job.catch((e) => console.error('[telegram] send:', e.message));
  return job.catch(() => null);
}

/** One line naming the project a message is about. */
const head = (p: Project) => `<b>${esc(p.name)}</b>`;

/** The manager's own words (Markdown) under a project line, as Telegram HTML. */
function sendFromManager(p: Project | null, md: string, name = p?.name ?? '') {
  return send(`<b>${esc(name)}</b> · ${esc(roleLabel('manager'))}\n\n${mdToHtml(md)}`, { html: true });
}

// ---------------------------------------------------------------- views

const STATUS_NAME = (): Record<TaskStatus, string> => ({
  backlog: t('Bekleyen'),
  todo: t('Yapılacak'),
  in_progress: t('Yapılıyor'),
  review: t('İncelemede'),
  done: t('Bitti'),
  blocked: t('Engelli'),
});

function projectState(p: Project): string {
  if (p.hold) return p.hold.state === 'pausing' ? t('proje::duraklatılıyor') : t('proje::duraklatıldı');
  return p.running ? t('proje::çalışıyor') : t('proje::kapalı');
}

function statusCard(p: Project): { text: string; buttons: Button[][] } {
  const rt = runtime(p.id);
  const tasks = db.tasks.list(p.id);
  const count = (s: TaskStatus) => tasks.filter((x) => x.status === s).length;
  const asks = db.attention.open(p.id);
  const roles = ROLES.filter((r) => r !== 'auditor' || rt.settings.auditor);
  const lines = [
    `${head(p)} · ${projectState(p)}`,
    '',
    ...roles.map((r) => {
      const s = rt.status(r);
      return `<b>${esc(roleLabel(r))}</b>: ${esc(clip(s.activity || s.state, 160))}`;
    }),
    '',
    `<b>${t('Görevler')}</b>: ${t('{doing} yapılıyor · {review} incelemede · {todo} yapılacak · {done} bitti', {
      doing: count('in_progress'),
      review: count('review'),
      todo: count('todo') + count('backlog'),
      done: count('done'),
    })}${count('blocked') ? ` · ${t('{n} engelli', { n: count('blocked') })}` : ''}`,
    ...tasks.filter((x) => x.status === 'in_progress').slice(0, 3).map((x) => `#${x.id} ${esc(clip(x.title, 80))}`),
    asks.length ? `\n<b>${t('Senden cevap bekleyen {n} soru var', { n: asks.length })}</b>` : '',
  ];
  const buttons: Button[][] = [
    [
      { text: t('Görevler'), callback_data: `t:${p.id}` },
      { text: `${t('Sorular')}${asks.length ? ` (${asks.length})` : ''}`, callback_data: `q:${p.id}` },
    ],
    [
      p.hold ? { text: t('Devam et'), callback_data: `u:${p.id}` } : { text: t('Duraklat'), callback_data: `h:${p.id}` },
      { text: t('Yenile'), callback_data: `s:${p.id}` },
    ],
    ...(store.webAppUrl ? [[{ text: t('Uygulamada aç'), web_app: { url: `${store.webAppUrl}/?project=${encodeURIComponent(p.id)}` } }]] : []),
  ];
  return { text: lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n').trim(), buttons };
}

function taskList(p: Project): string {
  const tasks = db.tasks.list(p.id);
  const names = STATUS_NAME();
  const group = (s: TaskStatus, max: number) => {
    const list = tasks.filter((x) => x.status === s);
    if (!list.length) return [];
    return [
      `\n<b>${esc(names[s])}</b> (${list.length})`,
      ...list.slice(0, max).map((x) => `#${x.id} ${esc(clip(x.title, 90))}`),
      ...(list.length > max ? [t('… ve {n} görev daha', { n: list.length - max })] : []),
    ];
  };
  const lines = [
    `${head(p)} · ${t('Görevler')}`,
    ...group('in_progress', 10),
    ...group('review', 10),
    ...group('blocked', 10),
    ...group('todo', 15),
    ...group('backlog', 10),
    ...group('done', 5),
  ];
  if (lines.length === 1) lines.push('', t('Kanban boş.'));
  lines.push('', t('Ayrıntı için: /gorev <numara>'));
  return lines.join('\n');
}

function taskDetail(task: Task): string {
  const names = STATUS_NAME();
  const comments = db.tasks.comments(task.id).slice(-3);
  return [
    `<b>#${task.id} ${esc(task.title)}</b>`,
    `${esc(names[task.status])} · ${esc(task.priority)}`,
    '',
    esc(clip(task.description || t('(açıklama yok)'), 3000)),
    ...(comments.length ? ['', `<b>${t('Son yorumlar')}</b>`, ...comments.map((c) => `• ${esc(c.author)}: ${esc(clip(c.text, 300))}`)] : []),
  ].join('\n');
}

function askButtons(a: Attention): Button[][] | undefined {
  if (a.action?.type === 'fuse')
    return [[{ text: t('Devam et'), callback_data: `f:${a.id}:continue` }, { text: t('Sınırsız'), callback_data: `f:${a.id}:unlimited` }]];
  if (a.action?.type === 'skills') return [[{ text: t('Onayla'), callback_data: `k:${a.id}:1` }, { text: t('Reddet'), callback_data: `k:${a.id}:0` }]];
  const opts = a.options.slice(0, 5).map((o, i) => [{ text: clip(o, 60), callback_data: `a:${a.id}:${i}` }]);
  return opts.length ? opts : undefined;
}

async function sendAsk(p: Project, a: Attention) {
  const text = [
    `${head(p)} · ${esc(t('{role} soruyor', { role: roleLabel(a.role) }))}`,
    '',
    `<b>${esc(a.need)}</b>`,
    a.reason ? `\n${mdToHtml(clip(a.reason, 2500))}` : '',
    '',
    `<i>${a.options.length || a.action ? t('Bir seçeneğe bas ya da bu mesajı yanıtlayarak kendi cevabını yaz.') : t('Bu mesajı yanıtlayarak cevabını yaz.')}</i>`,
  ].join('\n');
  const msg = await send(text, { html: true, buttons: askButtons(a) });
  if (msg) {
    store.asks = [...store.asks.filter((x) => x.att !== a.id), { msg, att: a.id }].slice(-200);
    save();
  }
}

// ---------------------------------------------------------------- the manager's replies

/**
 * A message the user wrote on the phone opens a window on that project: once the manager's turn that received it
 * ends, the text it wrote in that turn goes back as one message. Meanwhile the phone shows that work goes on:
 * Telegram's "typing…" and one progress message (time, the last steps) that is edited in place and removed
 * when the answer arrives.
 */
interface Window {
  msgIds: Set<number>;
  delivered: boolean;
  /** The manager was seen working after the message reached it: its next idle state ends that turn. */
  worked: boolean;
  busy: boolean;
  items: Map<string, string>;
  /** Tool calls and commands of the turn, by chat item id (the last few are shown). */
  steps: Map<string, { name: string; done: boolean }>;
  opened: number;
  progress: { msg: number | null; text: string; timer: ReturnType<typeof setInterval> | null; creating: boolean };
}
const windows = new Map<string, Window>();
const PROGRESS_TICK = 4500; // "typing…" lasts 5 s on the phone
const PROGRESS_AFTER = 6000; // a quick answer needs no progress message

/** A readable step name: mcp__selfdrive__kanban_list / selfdrive.kanban_list -> kanban_list; a command clipped. */
function stepName(kind: string, title: string | undefined): string {
  const raw = String(title ?? '').trim();
  if (kind === 'command') return `$ ${clip(raw.split('\n')[0] || 'shell', 48)}`;
  if (kind === 'file') return t('dosya değişiklikleri');
  return clip(raw.replace(/^mcp__[^_]+(?:_[^_]+)*?__/, '').replace(/^[\w-]+\./, '') || 'tool', 48);
}

const elapsed = (since: number) => {
  const s = Math.round((Date.now() - since) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function progressText(p: Project, w: Window): string {
  const head = w.delivered
    ? t('{name} yöneticisi çalışıyor · {time}', { name: p.name, time: elapsed(w.opened) })
    : t('{name} yöneticisi önceki işini bitiriyor, mesajın sırada · {time}', { name: p.name, time: elapsed(w.opened) });
  const steps = [...w.steps.values()].slice(-5).map((x) => `${x.done ? '✓' : '…'} ${x.name}`);
  const more = w.steps.size > 5 ? [t('… {n} adım daha önce', { n: w.steps.size - 5 })] : [];
  return [head, ...more, ...steps].join('\n');
}

function tick(projectId: string) {
  const w = windows.get(projectId);
  const p = db.projects.get(projectId);
  if (!w || !p || !store.owner) return;
  if (Date.now() - w.opened > WINDOW_TTL) return flush(projectId);
  void call('sendChatAction', { chat_id: store.owner.id, action: 'typing' }).catch(() => {});
  if (Date.now() - w.opened < PROGRESS_AFTER) return;
  const text = progressText(p, w);
  if (text === w.progress.text || w.progress.creating) return;
  w.progress.text = text;
  if (w.progress.msg) {
    void call('editMessageText', { chat_id: store.owner.id, message_id: w.progress.msg, text }).catch(() => {});
  } else {
    w.progress.creating = true;
    void send(text).then((id) => {
      w.progress.creating = false;
      if (windows.get(projectId) === w) w.progress.msg = id;
      else if (id) void call('deleteMessage', { chat_id: store.owner!.id, message_id: id }).catch(() => {}); // the answer came first
    });
  }
}

function openWindow(projectId: string, msgId: number) {
  let w = windows.get(projectId);
  if (!w) {
    const busy = ['working', 'starting'].includes(runtime(projectId).status('manager').state);
    w = {
      msgIds: new Set(),
      delivered: false,
      worked: false,
      busy,
      items: new Map(),
      steps: new Map(),
      opened: Date.now(),
      progress: { msg: null, text: '', timer: null, creating: false },
    };
    windows.set(projectId, w);
    w.progress.timer = setInterval(() => tick(projectId), PROGRESS_TICK);
    tick(projectId);
  }
  w.msgIds.add(msgId);
}

function closeWindow(projectId: string): Window | null {
  const w = windows.get(projectId) ?? null;
  windows.delete(projectId);
  if (w?.progress.timer) clearInterval(w.progress.timer);
  if (w?.progress.msg && store.owner) void call('deleteMessage', { chat_id: store.owner.id, message_id: w.progress.msg }).catch(() => {});
  return w;
}

function flush(projectId: string) {
  const w = closeWindow(projectId);
  const p = db.projects.get(projectId);
  if (!w || !p) return;
  const body = [...w.items.values()].map((s) => s.trim()).filter(Boolean).join('\n\n');
  const did = w.steps.size ? `\n\n${t('({n} adım çalıştırdı)', { n: w.steps.size })}` : '';
  if (body) void sendFromManager(p, body);
  else if (w.delivered) void sendFromManager(p, `${t('Turu yazılı bir cevap vermeden bitirdi.')}${did}`);
  else void send(`${p.name}\n\n${t('Mesajın yöneticiye henüz ulaşmadı (yönetici durdu ya da uzun süre meşgul). Mesaj sırada duruyor; /durum ile bakabilirsin.')}`);
}

function onBus(m: ServerMessage) {
  if (!store.owner || !store.enabled) return;
  if (m.type === 'chat' && m.item.role === 'manager') {
    const w = windows.get(m.projectId);
    if (!w) return;
    const n = Number(m.item.id.replace(/^msg-/, ''));
    if (m.item.kind === 'user' && m.item.status === 'delivered' && w.msgIds.has(n)) {
      w.delivered = true;
      w.worked = w.busy; // steered into a running turn: that turn's end is the answer
      w.items.clear(); // what came before belongs to the turn that was already running
      w.steps.clear();
    } else if (m.item.kind === 'agent' && w.delivered && m.item.text && !m.item.id.startsWith('share-')) {
      w.items.set(m.item.id, m.item.text);
    } else if ((m.item.kind === 'tool' || m.item.kind === 'command' || m.item.kind === 'file') && w.delivered) {
      const prev = w.steps.get(m.item.id);
      const name = prev?.name && m.item.kind !== 'command' ? prev.name : stepName(m.item.kind, m.item.title);
      w.steps.set(m.item.id, { name, done: !!m.item.status && m.item.status !== 'running' && m.item.status !== 'inProgress' && m.item.status !== 'in_progress' });
    }
  } else if (m.type === 'agent' && m.status.role === 'manager') {
    const w = windows.get(m.projectId);
    if (!w) return;
    w.busy = m.status.state === 'working' || m.status.state === 'starting';
    if (w.busy && w.delivered) w.worked = true;
    if (!w.busy && w.delivered && w.worked) flush(m.projectId);
    else if (Date.now() - w.opened > WINDOW_TTL) flush(m.projectId);
  } else if (m.type === 'attention') {
    const p = db.projects.get(m.projectId);
    if (!p) return;
    if (m.attention.status === 'open') {
      if (!store.asks.some((x) => x.att === m.attention.id)) void sendAsk(p, m.attention);
    } else {
      const ask = store.asks.find((x) => x.att === m.attention.id);
      if (!ask) return;
      store.asks = store.asks.filter((x) => x !== ask);
      save();
      const mark = m.attention.status === 'answered' ? `${t('Cevaplandı')}: ${clip(m.attention.answer ?? '', 200)}` : t('Kapatıldı');
      void call('editMessageReplyMarkup', { chat_id: store.owner.id, message_id: ask.msg, reply_markup: { inline_keyboard: [] } }).catch(() => {});
      void send(mark, { replyTo: ask.msg });
    }
  } else if (m.type === 'task') {
    onTask(m.projectId, m.task);
  } else if (m.type === 'tasks') {
    for (const x of m.tasks) onTask(m.projectId, x);
  } else if (m.type === 'evidence' && m.evidence.kind === 'verdict') {
    onVerdict(m.projectId, m.evidence.taskId, m.evidence.data);
  } else if (m.type === 'report') {
    const p = db.projects.get(m.projectId);
    if (p) void send(`${head(p)} · ${esc(m.title)}\n\n${mdToHtml(clip(m.summary, 3500))}`, { html: true });
  }
}

/** A file to the phone: images as photos (shown inline), the rest as documents. */
async function sendFile(f: StoredFile, caption: string) {
  const owner = store.owner;
  if (!owner || !store.token) return;
  const photo = /^image\/(png|jpeg|webp)$/.test(f.mime) && f.size <= 10 * 1024 * 1024;
  const form = new FormData();
  form.set('chat_id', String(owner.id));
  if (caption) form.set('caption', clip(caption, 1000));
  form.set(photo ? 'photo' : 'document', new Blob([readFile(f.path)], { type: f.mime }), f.name);
  const job = queue.then(async () => {
    const res = await fetch(`${API}/bot${store.token}/${photo ? 'sendPhoto' : 'sendDocument'}`, { method: 'POST', body: form, signal: AbortSignal.timeout(120_000) });
    const data: any = await res.json().catch(() => ({}));
    if (!data.ok) throw new TgError(data.error_code ?? res.status, String(data.description ?? `HTTP ${res.status}`));
  });
  queue = job.catch((e) => console.error('[telegram] file:', e.message));
  await job;
}

/** share_file: the manager's file reaches the phone too, when Telegram is connected. Returns a note for the tool result. */
export async function shareToPhone(projectId: string, f: StoredFile, caption: string): Promise<string> {
  if (!store.token || !store.owner || !store.enabled) return '';
  const p = db.projects.get(projectId);
  await sendFile(f, `${p?.name ?? ''} · ${roleLabel('manager')}${caption ? `\n${caption}` : ''}`);
  return ' and on their phone';
}

// ---------------------------------------------------------------- board moves

/**
 * Short lines when a task is reported done (review), when its review lands (accepted, fix required, evidence
 * missing) and when it closes. Moves of the same task within a few seconds become one line.
 */
const lastStatus = new Map<number, TaskStatus>();
const pendingMoves = new Map<string, { timer: ReturnType<typeof setTimeout>; tasks: Map<number, { title: string; steps: string[] }> }>();

function seedStatuses() {
  for (const p of db.projects.list()) for (const x of db.tasks.list(p.id)) lastStatus.set(x.id, x.status);
}

function noteMove(projectId: string, task: { id: number; title: string }, step: string) {
  if (!store.taskEvents) return;
  let batch = pendingMoves.get(projectId);
  if (!batch) {
    batch = { timer: setTimeout(() => flushMoves(projectId), 4000), tasks: new Map() };
    pendingMoves.set(projectId, batch);
  }
  const entry = batch.tasks.get(task.id) ?? { title: task.title, steps: [] };
  if (!entry.steps.includes(step)) entry.steps.push(step);
  batch.tasks.set(task.id, entry);
}

function flushMoves(projectId: string) {
  const batch = pendingMoves.get(projectId);
  pendingMoves.delete(projectId);
  const p = db.projects.get(projectId);
  if (!batch || !p) return;
  const lines = [...batch.tasks].map(([id, e]) => `#${id} ${esc(clip(e.title, 70))}\n${esc(e.steps.join(' · '))}`);
  void send(`${head(p)}\n\n${lines.join('\n\n')}`, { html: true });
}

function onTask(projectId: string, task: Task) {
  const before = lastStatus.get(task.id);
  lastStatus.set(task.id, task.status);
  if (!before || before === task.status) return;
  if (task.status === 'review') noteMove(projectId, task, t('Tamamlandı, incelemeye geçti'));
  else if (task.status === 'done') noteMove(projectId, task, t('Onaylandı, kapandı'));
  else if (task.status === 'blocked') noteMove(projectId, task, t('Engellendi'));
}

function onVerdict(projectId: string, taskId: number | null, data: any) {
  const task = taskId != null ? db.tasks.get(taskId) : null;
  if (!task) return;
  const v = data?.verdict;
  const why = clip(String(data?.summary ?? '').split('\n')[0], 160);
  if (v === 'pass') noteMove(projectId, task, t('İncelendi: kabul edildi'));
  else if (v === 'fail') noteMove(projectId, task, t('İncelendi: düzeltme istendi. {why}', { why }));
  else if (v === 'needs_evidence') noteMove(projectId, task, t('İncelendi: kanıt eksik. {why}', { why }));
}

/** The manager's own message to the user's phone (MCP tool telegram_send). */
export async function managerSend(projectId: string, text: string): Promise<string> {
  if (!store.token || !store.owner) throw new Error('Telegram is not connected on this machine; the user did not set up a bot. Use request_user or your chat reply instead.');
  if (!store.enabled) throw new Error('The user switched Telegram off on this machine.');
  const p = db.projects.get(projectId);
  const id = await sendFromManager(p, text, p?.name ?? projectId);
  if (!id) throw new Error('Telegram did not accept the message; try again later.');
  return 'Sent to the user\'s phone.';
}

// ---------------------------------------------------------------- incoming

const COMMANDS = () => [
  { command: 'projeler', description: t('Projeyi seç') },
  { command: 'durum', description: t('Seçili projenin durumu') },
  { command: 'gorevler', description: t('Kanban görevleri') },
  { command: 'gorev', description: t('Bir görevin ayrıntısı: /gorev 12') },
  { command: 'sorular', description: t('Senden cevap bekleyen sorular') },
  { command: 'duraklat', description: t('Projeyi güvenli duraklat') },
  { command: 'devam', description: t('Duraklatılan projeye devam et') },
  { command: 'yardim', description: t('Komutlar') },
];

function help(): string {
  return [
    `<b>SelfDrive</b>`,
    t('Bir proje seç, sonra yazdığın her şey o projenin yöneticisine gider; cevabı buraya gelir.'),
    '',
    ...COMMANDS().map((c) => `/${c.command} — ${esc(c.description)}`),
  ].join('\n');
}

function current(): Project | null {
  const p = store.current ? db.projects.get(store.current) : null;
  if (!p && store.current) {
    store.current = null;
    save();
  }
  return p;
}

async function pickProject(text = t('Hangi projeyle konuşmak istiyorsun?')) {
  const list = db.projects.list();
  if (!list.length) return void send(t('Bu makinede proje yok.'));
  const cur = store.current;
  await send(text, {
    buttons: list.slice(0, 40).map((p) => [{ text: `${p.id === cur ? '● ' : ''}${clip(p.name, 40)} · ${projectState(p)}`, callback_data: `p:${p.id}` }]),
  });
}

async function showStatus(p: Project) {
  const c = statusCard(p);
  await send(c.text, { html: true, buttons: c.buttons });
}

async function showAsks(p: Project) {
  const asks = db.attention.open(p.id);
  if (!asks.length) return void send(`${head(p)}\n${t('Senden cevap bekleyen soru yok.')}`, { html: true });
  for (const a of asks) await sendAsk(p, a);
}

async function pause(p: Project) {
  if (p.hold) return void send(`${head(p)}\n${t('Proje zaten duraklatılmış.')}`, { html: true });
  await runtime(p.id).hold(false);
  await send(`${head(p)}\n${t('Duraklatılıyor: çalışan ajanlar işlerini güvenli bir noktaya getirip duracak.')}`, { html: true });
}

async function resume(p: Project) {
  if (!p.hold) return void send(`${head(p)}\n${t('Proje duraklatılmış değil.')}`, { html: true });
  await runtime(p.id).unhold('user');
  await send(`${head(p)}\n${t('Devam ediyor.')}`, { html: true });
}

async function withProject(fn: (p: Project) => Promise<void>) {
  const p = current();
  if (!p) return pickProject(t('Önce bir proje seç:'));
  await fn(p);
}

async function onCommand(cmd: string, arg: string) {
  switch (cmd) {
    case 'start':
    case 'yardim':
    case 'help':
      await send(help(), { html: true });
      if (!current()) await pickProject();
      return;
    case 'projeler':
      return pickProject();
    case 'durum':
      return withProject(showStatus);
    case 'gorevler':
      return withProject(async (p) => void (await send(taskList(p), { html: true })));
    case 'gorev':
      return withProject(async (p) => {
        const id = Number(arg.replace(/^#/, ''));
        const task = Number.isInteger(id) ? db.tasks.get(id) : null;
        if (!task || task.projectId !== p.id) return void (await send(t('Bu projede #{id} numaralı görev yok.', { id: arg || '?' })));
        await send(taskDetail(task), { html: true });
      });
    case 'sorular':
      return withProject(showAsks);
    case 'duraklat':
      return withProject(pause);
    case 'devam':
      return withProject(resume);
    default:
      await send(t('Bilinmeyen komut. /yardim yaz.'));
  }
}

async function toManager(p: Project, text: string, msgId: number) {
  const msg = runtime(p.id).postUserMessage('manager', text);
  openWindow(p.id, msg.id);
  // a small mark instead of a message: it reached the manager's queue
  void call('setMessageReaction', { chat_id: store.owner!.id, message_id: msgId, reaction: [{ type: 'emoji', emoji: '👀' }] }).catch(() => {});
}

async function answer(attId: number, value: string | null, approve?: boolean) {
  const a = db.attention.get(attId);
  if (!a || a.status !== 'open') return void (await send(t('Bu soru artık açık değil.')));
  await runtime(a.projectId).answerAttention(a.id, value, approve);
}

/** A Telegram file into the project's file store (the Bot API serves up to 20 MB). */
async function download(projectId: string, fileId: string, name: string): Promise<StoredFile> {
  const info = await call<{ file_path?: string; file_size?: number }>('getFile', { file_id: fileId });
  if (!info.file_path || (info.file_size ?? 0) > MAX_FILE) throw new Error(t('Dosya çok büyük; Telegram botları en fazla 20 MB indirebilir.'));
  const res = await fetch(`${API}/file/bot${store.token}/${info.file_path}`, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const ext = info.file_path.match(/\.\w+$/)?.[0] ?? '';
  return saveFile(projectId, /\.\w+$/.test(name) ? name : `${name}${ext}`, Buffer.from(await res.arrayBuffer()));
}

function fileOf(msg: any): { id: string; name: string } | null {
  if (msg.photo?.length) return { id: msg.photo.at(-1).file_id, name: `photo-${msg.message_id}` };
  const d = msg.document ?? msg.video ?? msg.audio ?? msg.voice ?? msg.video_note;
  if (d?.file_id) return { id: d.file_id, name: d.file_name ?? `${msg.voice ? 'voice' : msg.video ? 'video' : 'file'}-${msg.message_id}` };
  return null;
}

/** Photos sent together arrive as separate messages with one media_group_id: they go to the manager as one. */
const albums = new Map<string, { timer: ReturnType<typeof setTimeout>; msgs: any[] }>();

async function filesToManager(msgs: any[]) {
  const p = current();
  if (!p) return pickProject(t('Dosyanı hangi projenin yöneticisine ileteyim? Seçtikten sonra tekrar gönder.'));
  const saved: StoredFile[] = [];
  for (const m of msgs) {
    const f = fileOf(m);
    if (f) saved.push(await download(p.id, f.id, f.name));
  }
  const caption = msgs.map((m) => String(m.caption ?? '').trim()).filter(Boolean).join('\n');
  await toManager(p, (caption || t('(dosya gönderdim)')) + attachBlock(saved), msgs[0].message_id);
}

async function onMessage(msg: any) {
  const text: string = (msg.text ?? '').trim();
  if (fileOf(msg)) {
    const group = msg.media_group_id ? String(msg.media_group_id) : null;
    if (!group) return filesToManager([msg]);
    const a = albums.get(group) ?? { timer: setTimeout(() => {}, 0), msgs: [] };
    clearTimeout(a.timer);
    a.msgs.push(msg);
    a.timer = setTimeout(() => {
      albums.delete(group);
      void filesToManager(a.msgs).catch((e) => send(t('Olmadı: {error}', { error: clip(String(e.message ?? e), 500) })));
    }, 1500);
    albums.set(group, a);
    return;
  }
  if (!text) return void (await send(t('Bu türde mesajı iletemiyorum; yazı, fotoğraf ya da dosya gönder.')));
  const cmd = text.match(/^\/([a-z_]+)(?:@\w+)?\s*([\s\S]*)$/i);
  if (cmd) return onCommand(cmd[1].toLowerCase(), cmd[2].trim());
  const replied = msg.reply_to_message?.message_id;
  const ask = replied ? store.asks.find((x) => x.msg === replied) : null;
  if (ask) return answer(ask.att, text);
  const p = current();
  if (!p) return pickProject(t('Mesajını hangi projenin yöneticisine ileteyim? Seçtikten sonra tekrar yaz.'));
  await toManager(p, text, msg.message_id);
}

async function onCallback(q: any) {
  const data: string = q.data ?? '';
  const [kind, id, extra] = data.split(':');
  void call('answerCallbackQuery', { callback_query_id: q.id }).catch(() => {});
  if (kind === 'a' || kind === 'f' || kind === 'k') {
    const a = db.attention.get(Number(id));
    if (!a || a.status !== 'open') return void (await send(t('Bu soru artık açık değil.')));
    if (kind === 'a') return answer(a.id, a.options[Number(extra)] ?? null);
    if (kind === 'f') return answer(a.id, extra);
    return answer(a.id, null, extra === '1');
  }
  const p = db.projects.get(id ?? '');
  if (!p) return void (await send(t('Proje bulunamadı.')));
  if (kind === 'p') {
    store.current = p.id;
    save();
    await showStatus(p);
    return void (await send(t('Artık {name} yöneticisiyle konuşuyorsun. Yazdığın her şey ona gider.', { name: p.name })));
  }
  if (kind === 's') return showStatus(p);
  if (kind === 't') return void (await send(taskList(p), { html: true }));
  if (kind === 'q') return showAsks(p);
  if (kind === 'h') return pause(p);
  if (kind === 'u') return resume(p);
}

async function onUpdate(u: any) {
  const from = u.message?.from ?? u.callback_query?.from;
  const chat = u.message?.chat ?? u.callback_query?.message?.chat;
  if (!from || chat?.type !== 'private') return;
  // Pairing: the one-time code from the UI makes this Telegram account the owner.
  if (u.message && !store.owner) {
    const m = String(u.message.text ?? '').match(/^\/start\s+([A-Za-z0-9]+)$/);
    if (m && store.pair && store.pair.expires > Date.now() && m[1] === store.pair.code) {
      store.owner = { id: from.id, name: [from.first_name, from.last_name].filter(Boolean).join(' ') || from.username || String(from.id) };
      store.pair = null;
      save();
      bus.send({ type: 'telegram' });
      void applyMenuButton();
      await send(`${t('Eşleşme tamam. Bu bot artık yalnızca sana cevap verir.')}\n\n${help()}`, { html: true });
      await pickProject();
    }
    return;
  }
  if (!store.owner || from.id !== store.owner.id) return; // anyone else: no answer at all
  try {
    if (u.message) await onMessage(u.message);
    else if (u.callback_query) await onCallback(u.callback_query);
  } catch (e: any) {
    await send(t('Olmadı: {error}', { error: clip(String(e.message ?? e), 500) }));
  }
}

// ---------------------------------------------------------------- polling

function setState(s: State, error: string | null = null) {
  if (state.state === s && state.error === error) return;
  state = { state: s, error };
  bus.send({ type: 'telegram' });
}

async function poll(ctl: AbortController) {
  let backoff = 2000;
  while (!ctl.signal.aborted) {
    try {
      const updates = await call<any[]>(
        'getUpdates',
        { offset: store.offset, timeout: 50, allowed_updates: ['message', 'callback_query'] },
        { signal: AbortSignal.any([ctl.signal, AbortSignal.timeout(65_000)]) },
      );
      setState('running');
      backoff = 2000;
      for (const u of updates) {
        // A loop stopped mid-batch (another bot, polling restarted) must not touch the store that replaced it:
        // its offset would confirm, and so drop, the new loop's updates. Unread ones stay for the new loop.
        if (ctl.signal.aborted) return;
        store.offset = u.update_id + 1;
        save();
        await onUpdate(u).catch((e) => console.error('[telegram] update:', e.message));
      }
    } catch (e: any) {
      if (ctl.signal.aborted) return;
      if (e instanceof TgError && e.code === 401) {
        setState('error', t('Telegram token geçersiz; botu yeniden bağla.'));
        return;
      }
      if (e instanceof TgError && e.code === 409)
        setState('error', t('Bu botu başka bir yer de dinliyor (başka bir makine ya da webhook). Her makinenin ayrı botu olmalı.'));
      else if (e.name !== 'TimeoutError') setState('error', t('Telegram\'a ulaşılamıyor: {error}', { error: clip(String(e.message), 200) }));
      await new Promise((r) => setTimeout(r, backoff));
      backoff = Math.min(backoff * 2, 60_000);
    }
  }
}

function stop() {
  poller?.abort();
  poller = null;
  setState('off');
}

function start() {
  stop();
  if (!store.token || !store.enabled) return;
  const ctl = new AbortController();
  poller = ctl;
  void call('setMyCommands', { commands: COMMANDS() }).catch(() => {});
  void poll(ctl);
}

let listening = false;
export function startTelegram() {
  if (!listening) {
    seedStatuses();
    bus.on('message', onBus);
    listening = true;
  }
  start();
}

export function stopTelegram() {
  closeAll();
  stop();
}

// ---------------------------------------------------------------- the settings screen

export function view() {
  return {
    configured: !!store.token,
    enabled: store.enabled,
    bot: store.bot,
    owner: store.owner ? { name: store.owner.name } : null,
    pair: store.pair && store.pair.expires > Date.now() ? store.pair : null,
    state: state.state,
    error: state.error,
    taskEvents: store.taskEvents,
    webAppUrl: store.webAppUrl,
  };
}

export async function setToken(token: string) {
  token = token.trim();
  if (!/^\d+:[A-Za-z0-9_-]{30,}$/.test(token)) throw new Error(t('Bu bir Telegram bot token\'ına benzemiyor (BotFather\'ın verdiği 123456:ABC… biçiminde olmalı).'));
  const me = await call<{ id: number; username: string; first_name: string }>('getMe', {}, { token }).catch((e) => {
    throw new Error(t('Telegram bu token\'ı kabul etmedi: {error}', { error: e.message }));
  });
  const sameBot = store.bot?.id === me.id;
  store = { ...store, token, bot: { id: me.id, username: me.username, name: me.first_name }, offset: sameBot ? store.offset : 0, ...(sameBot ? {} : { owner: null, current: null, asks: [], pair: null }) };
  save();
  start();
  return view();
}

export function newPairCode() {
  if (!store.token) throw new Error(t('Önce bot token\'ını kaydet.'));
  store.pair = { code: randomBytes(6).toString('hex'), expires: Date.now() + PAIR_TTL };
  store.owner = null;
  save();
  if (!poller) start();
  return view();
}

function closeAll() {
  for (const id of [...windows.keys()]) closeWindow(id);
}

export function unpair() {
  closeAll();
  store = { ...store, owner: null, pair: null, current: null, asks: [] };
  save();
  return view();
}

// ---------------------------------------------------------------- Mini App

/** The bot's menu button opens SelfDrive inside Telegram when an address is set; otherwise the command list. */
async function applyMenuButton() {
  if (!store.token || !store.owner) return;
  const menu_button = store.webAppUrl ? { type: 'web_app', text: 'SelfDrive', web_app: { url: store.webAppUrl } } : { type: 'commands' };
  await call('setChatMenuButton', { chat_id: store.owner.id, menu_button }).catch((e) => console.error('[telegram] menu button:', e.message));
}

export async function setWebAppUrl(url: string | null) {
  const clean = url?.trim().replace(/\/+$/, '') || null;
  if (clean) {
    let u: URL;
    try {
      u = new URL(clean);
    } catch {
      throw new Error(t('Geçerli bir adres değil'));
    }
    if (u.protocol !== 'https:') throw new Error(t('Telegram uygulama adresi https olmalı'));
  }
  store.webAppUrl = clean;
  save();
  await applyMenuButton();
  return view();
}

/** This machine's Tailscale HTTPS name, and whether tailscale serve already publishes SelfDrive there. */
export async function webAppHelp() {
  const ts = await tailscale().catch(() => null);
  const host = ts?.running ? ts.dnsName : null;
  let serving = false;
  if (host) {
    try {
      const cfg = JSON.parse((await tailscaleRun(['serve', 'status', '--json'])) || '{}');
      const handlers = Object.entries(cfg.Web ?? {}).find(([k]) => k.split(':')[0] === host)?.[1] as any;
      const proxy = handlers?.Handlers?.['/']?.Proxy;
      serving = typeof proxy === 'string' && new RegExp(`^(https?://)?(127\\.0\\.0\\.1|localhost):${PORT}/?$`).test(proxy);
    } catch {
      serving = false;
    }
  }
  return { url: host ? `https://${host}` : null, serving, command: `tailscale serve --bg ${PORT}` };
}

/** The user's click in the settings: publish this daemon on the tailnet over HTTPS (tailnet only, not the internet). */
export async function enableServe() {
  try {
    await tailscaleRun(['serve', '--bg', String(PORT)], 60_000);
  } catch (e: any) {
    const msg = String(e.stderr || e.message || e).trim();
    throw new Error(t('tailscale serve açılamadı: {error}. Bu makinede elle çalıştır: {cmd}', { error: clip(msg, 300), cmd: `tailscale serve --bg ${PORT}` }));
  }
  return webAppHelp();
}

/**
 * Mini App sign-in: Telegram signs the launch data with a key derived from the bot token; valid, fresh data from
 * the paired account is as good as a password on this machine.
 */
export function verifyInitData(initData: string): boolean {
  if (!store.token || !store.owner || !store.webAppUrl || !initData || initData.length > 4096) return false;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash') ?? '';
  params.delete('hash');
  const check = [...params.entries()]
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(store.token).digest();
  const want = createHmac('sha256', secret).update(check).digest();
  const got = Buffer.from(hash, 'hex');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return false;
  const age = Date.now() / 1000 - Number(params.get('auth_date') ?? 0);
  if (!(age >= -60 && age < 24 * 3600)) return false;
  try {
    return JSON.parse(params.get('user') ?? '{}').id === store.owner.id;
  } catch {
    return false;
  }
}

export function setTaskEvents(on: boolean) {
  store.taskEvents = on;
  save();
  return view();
}

export function setEnabled(on: boolean) {
  store.enabled = on;
  save();
  if (on) start();
  else stop();
  return view();
}

export function removeBot() {
  stop();
  closeAll();
  store = { ...EMPTY };
  save();
  return view();
}
