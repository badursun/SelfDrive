#!/usr/bin/env node
/**
 * SelfDrive end-to-end tests: real daemons (temporary data folders and ports), stand-in agents, no real CLI and no
 * subscription use. `pnpm test:e2e` — about a minute. Each scenario starts its own daemons and removes them after.
 *
 *  1. fallback chain: transient errors are retried, then a backup takes over with the user's request, then back
 *  2. machines: pairing (a wrong code refused), the relayed screen, auth checks, unpairing tells the other side
 *  3. shared project + mailbox: link, branch guard hook, request/reply/close/archive, delivery after the peer was off
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FAKE = join(ROOT, 'tests', 'e2e', 'fake-acp.mjs');
const TSX = join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const PASS = 'e2e-test-password';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, what) => {
  console.log(`  ${cond ? '✓' : '✗'} ${what}`);
  if (!cond) failures++;
};

// ---------------- daemons ----------------

const daemons = [];
const homes = new Set();
async function daemon(name, port, extraEnv = {}, root) {
  const home = root ?? mkdtempSync(join(tmpdir(), `sd-e2e-${name}-`));
  homes.add(home);
  const child = spawn(process.execPath, [TSX, join(ROOT, 'server', 'index.ts')], {
    cwd: ROOT,
    env: { ...process.env, NODE_ENV: 'production', SELFDRIVE_HOME: home, SELFDRIVE_PORT: String(port), ...extraEnv },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let err = '';
  child.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
  const d = { name, port, home, child, url: `http://127.0.0.1:${port}`, err: () => err, extraEnv };
  daemons.push(d);
  for (let i = 0; i < 80; i++) {
    try {
      await fetch(`${d.url}/api/auth/status`);
      d.api = await client(d.url);
      return d;
    } catch {
      await sleep(250);
    }
  }
  throw new Error(`${name} did not start: ${err}`);
}
async function stop(d) {
  d.child.kill('SIGTERM');
  await new Promise((r) => d.child.once('exit', r));
  daemons.splice(daemons.indexOf(d), 1);
}
async function client(base) {
  let cookie = '';
  const call = async (method, path, body) => {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-selfdrive': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(`${method} ${path}: ${data.error ?? r.status}`), { status: r.status });
    return data;
  };
  const home = daemons.find((d) => base.endsWith(`:${d.port}`))?.home;
  const code = home && existsSync(join(home, 'setup-code')) ? readFileSync(join(home, 'setup-code'), 'utf8').trim() : '';
  await call('POST', '/api/auth/setup', { password: PASS, code }).catch(() => {});
  await call('POST', '/api/auth/login', { password: PASS });
  return call;
}
const cleanup = async () => {
  for (const d of [...daemons]) await stop(d).catch(() => {});
};

// ---------------- helpers ----------------

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();
function sharedRepo() {
  const root = mkdtempSync(join(tmpdir(), 'sd-e2e-repo-'));
  const origin = join(root, 'origin.git');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'clone', '-q', origin, join(root, 'a'));
  writeFileSync(join(root, 'a', 'README.md'), '# app\n');
  git(join(root, 'a'), 'add', '.');
  git(join(root, 'a'), 'commit', '-q', '-m', 'first');
  git(join(root, 'a'), 'push', '-q', 'origin', 'HEAD:main');
  git(root, 'clone', '-q', origin, join(root, 'b'));
  return root;
}
async function pair(A, B, names = ['Masaüstü', 'Laptop']) {
  await A.api('PUT', '/api/mesh/node', { name: names[0], enabled: true });
  await B.api('PUT', '/api/mesh/node', { name: names[1], enabled: true });
  const { code } = await A.api('POST', '/api/mesh/code');
  return B.api('POST', '/api/mesh/pair', { url: A.url, code, via: 'local' });
}

// ---------------- scenarios ----------------

async function fallbackChain() {
  console.log('\n1. Yedek ajan zinciri');
  const log = join(mkdtempSync(join(tmpdir(), 'sd-e2e-fake-')), 'fake.log');
  const home = mkdtempSync(join(tmpdir(), 'sd-e2e-fb-'));
  writeFileSync(
    join(home, 'adapters.json'),
    JSON.stringify([
      { id: 'fakefail', name: 'Sahte (hata)', acp: { command: process.execPath, args: [FAKE, 'fail'] } },
      { id: 'fakeok', name: 'Sahte (yedek)', acp: { command: process.execPath, args: [FAKE, 'ok'] } },
    ]),
  );
  const proj = mkdtempSync(join(tmpdir(), 'sd-e2e-proj-'));
  git(proj, 'init', '-q');
  const D = await daemon('fb', 4481, { SELFDRIVE_RETRY_DELAYS: '400,400,400', FAKE_LOG: log }, home);
  const p = await D.api('POST', '/api/projects', { name: 'fb', path: proj });
  const full = (await D.api('GET', '/api/projects')).find((x) => x.id === p.id);
  const link = (a) => ({ adapter: a, model: null, effort: null, permission: 'default' });
  await D.api('PATCH', `/api/projects/${p.id}`, {
    settings: { ...full.settings, autopilot: false, heartbeatMin: 0, agents: { ...full.settings.agents, manager: { ...link('fakefail'), fallbacks: [link('fakeok')] } } },
  });
  await D.api('POST', `/api/projects/${p.id}/agents/manager/start`);
  await sleep(800);
  await D.api('POST', `/api/projects/${p.id}/agents/manager/message`, { text: 'Durumu özetle lütfen.' });
  let st;
  const seen = new Set();
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    st = await D.api('GET', `/api/projects/${p.id}/state`);
    const a = st.agents.manager;
    if (a.retry) seen.add(`retry${a.retry.n}`);
    if (a.link.index > 0) seen.add('backup');
    if (seen.has('backup') && a.link.index === 0) {
      seen.add('back');
      break;
    }
  }
  ok(seen.has('retry1') && seen.has('retry3'), 'geçici hata 3 kez yeniden denendi');
  ok(seen.has('backup'), 'denemeler bitince yedek devraldı');
  ok(seen.has('back'), 'tur bitince ana ajana dönüldü');
  const prompts = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const handover = prompts.find((x) => x.mode === 'ok')?.prompt ?? '';
  ok(/SelfDrive hand-over/.test(handover), 'yedeğe devir notu gitti');
  ok(/Durumu özetle lütfen/.test(handover), 'devir notunda kullanıcının isteği var');
  await stop(D);
  rmSync(home, { recursive: true, force: true });
  rmSync(proj, { recursive: true, force: true });
}

async function machines() {
  console.log('\n2. Makineler');
  const A = await daemon('a', 4482);
  const B = await daemon('b', 4483);
  await A.api('PUT', '/api/mesh/node', { name: 'Masaüstü', enabled: true });
  await B.api('PUT', '/api/mesh/node', { name: 'Laptop', enabled: true });
  await A.api('POST', '/api/mesh/code');
  const bad = await B.api('POST', '/api/mesh/pair', { url: A.url, code: 'AAA-AAA', via: 'local' }).catch((e) => e);
  ok(bad instanceof Error && /Kod hatalı|wrong code|incorrect code/i.test(bad.message), 'yanlış kod reddedildi');
  const { code } = await A.api('POST', '/api/mesh/code');
  const r = await B.api('POST', '/api/mesh/pair', { url: A.url, code: code.toLowerCase(), via: 'local' });
  ok(r.peer?.name === 'Masaüstü' && r.oneWay === false, 'eşleme iki yönlü kuruldu (küçük harfli kod da geçer)');
  const reuse = await B.api('POST', '/api/mesh/pair', { url: A.url, code, via: 'local' }).catch((e) => e);
  ok(reuse instanceof Error, 'aynı kod ikinci kez kullanılamaz');
  const aId = (await B.api('POST', '/api/mesh/check')).peers[0].id;
  const proj = mkdtempSync(join(tmpdir(), 'sd-e2e-proj-'));
  await B.api('POST', `/m/${aId}/api/projects`, { name: 'uzak', path: proj });
  ok((await A.api('GET', '/api/projects')).some((p) => p.name === 'uzak'), 'uzak ekrandan açılan proje diğer makinede oluştu');
  ok((await fetch(`${B.url}/m/${aId}/api/projects`, { headers: { 'x-selfdrive': '1' } })).status === 401, 'oturumsuz aktarım reddedildi');
  ok((await fetch(`${A.url}/mesh/api/projects`, { headers: { 'x-selfdrive-peer': 'x'.repeat(43) } })).status === 401, 'sahte belirteç reddedildi');
  const managed = await B.api('GET', `/m/${aId}/api/mesh`).catch((e) => e);
  ok(managed instanceof Error, 'eşli makine diğerinin makine listesini yönetemez');
  await B.api('DELETE', `/api/mesh/peers/${aId}`);
  ok((await A.api('GET', '/api/mesh')).peers.length === 0, 'eşleşmeyi kaldırmak diğer tarafa da bildirildi');
  await stop(A);
  await stop(B);
  rmSync(proj, { recursive: true, force: true });
}

async function sharedProject() {
  console.log('\n3. Ortak proje ve posta kutusu');
  const repo = sharedRepo();
  let A = await daemon('a', 4484, { SELFDRIVE_OUTBOX_MS: '700' });
  let B = await daemon('b', 4485, { SELFDRIVE_OUTBOX_MS: '700' });
  await pair(A, B);
  const pa = await A.api('POST', '/api/projects', { name: 'ortak', path: join(repo, 'a') });
  const pb = await B.api('POST', '/api/projects', { name: 'ortak', path: join(repo, 'b') });
  const bId = (await A.api('GET', '/api/mesh')).peers[0].id;
  await A.api('POST', `/api/projects/${pa.id}/links`, { peerId: bId, peerProjectId: pb.id, main: 'here' });
  const sa = await A.api('GET', `/api/projects/${pa.id}/shared`);
  const sb = await B.api('GET', `/api/projects/${pb.id}/shared`);
  ok(sa.main === true && sb.main === false && sb.links[0]?.main === 'peer', 'bağlantı iki tarafta doğru (ana makine A)');
  ok(readFileSync(join(repo, 'b', '.git', 'hooks', 'pre-push'), 'utf8').includes('selfdrive:pre-push'), 'ana olmayan makineye kanca kuruldu');
  const brief = JSON.stringify(await B.api('GET', `/api/projects/${pb.id}/agents/developer/brief`));
  ok(brief.includes('sd/laptop/'), 'B yazılımcısına dal kuralı söylendi');

  const r1 = await A.api('POST', `/api/projects/${pa.id}/mail`, { subject: 'Login API', toRole: 'manager', kind: 'request', text: 'v2 hazır mı?' });
  const bl = await B.api('GET', `/api/projects/${pb.id}/mail`);
  ok(bl.threads[0]?.waitingOn === bl.me, 'istek B\'ye ulaştı, B\'nin yanıtı bekleniyor');
  const q = (await B.api('GET', `/api/projects/${pb.id}/state`)).messages.filter((m) => m.recipient === 'manager' && m.status === 'pending');
  ok(q.some((m) => m.text.includes('[Shared project · from Masaüstü')), 'B yöneticisinin kuyruğuna başlığıyla girdi');
  await B.api('POST', `/api/projects/${pb.id}/mail`, { threadId: r1.thread.id, toRole: 'manager', kind: 'reply', text: 'Evet, sd/laptop/login-v2.' });
  ok((await A.api('GET', `/api/projects/${pa.id}/mail`)).threads[0]?.waitingOn === null, 'yanıt bekleme durumunu kaldırdı');
  await A.api('POST', `/api/projects/${pa.id}/mail`, { threadId: r1.thread.id, kind: 'close', text: '' });
  ok((await B.api('GET', `/api/projects/${pb.id}/mail`)).threads.length === 0, 'kapatılan konu B\'de açık listeden çıktı');
  ok((await B.api('GET', `/api/projects/${pb.id}/mail?closed=1&q=v2`)).threads.length === 1, 'arşivde aranınca bulunuyor');

  await stop(B);
  const off = await A.api('POST', `/api/projects/${pa.id}/mail`, { subject: 'B kapalıyken', toRole: 'manager', kind: 'message', text: 'sonra ulaşmalı' });
  ok(off.delivered === false, 'B kapalıyken mesaj burada bekliyor');
  B = await daemon('b', 4485, { SELFDRIVE_OUTBOX_MS: '700' }, B.home);
  let got = false;
  for (let i = 0; i < 20 && !got; i++) {
    await sleep(400);
    got = (await B.api('GET', `/api/projects/${pb.id}/mail`)).threads.some((t) => t.subject === 'B kapalıyken');
  }
  ok(got, 'B açılınca bekleyen mesaj kendiliğinden ulaştı');
  await cleanup();
  rmSync(repo, { recursive: true, force: true });
}

// ---------------- run ----------------

const only = process.argv.slice(2);
const all = { fallback: fallbackChain, machines, shared: sharedProject };
try {
  for (const [name, fn] of Object.entries(all)) if (!only.length || only.includes(name)) await fn();
} catch (e) {
  failures++;
  console.error(`\n✗ ${e.message}`);
  for (const d of daemons) if (d.err()) console.error(`--- ${d.name} stderr ---\n${d.err()}`);
} finally {
  await cleanup();
  for (const h of homes) rmSync(h, { recursive: true, force: true });
}
console.log(failures ? `\n✗ ${failures} kontrol başarısız` : '\n✓ tüm uçtan uca kontroller geçti');
process.exit(failures ? 1 : 0);
