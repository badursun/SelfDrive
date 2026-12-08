import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'sd-release-'));
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_UPDATE_TICK_MS = '20';

// a fake paired machine: one running project that settles after a few polls, a self-update that is refused while
// an agent is busy, then comes back on the new build
const calls: string[] = [];
let holdPolls = 0;
let updateGets = 0;
let refusedOnce = false;
const project = { id: 'p1', name: 'Gamechestrator', running: true, hold: null as null | { state: string } };
const fake = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const send = (code: number, v: unknown) => (res.writeHead(code, { 'content-type': 'application/json' }), res.end(JSON.stringify(v)));
    const key = `${req.method} ${req.url}`;
    calls.push(key);
    if (req.headers['x-selfdrive-peer'] !== 'tok') return send(401, { error: 'unauthorized' });
    if (key === 'GET /mesh/hello') return send(200, { selfdrive: true, proto: 1, id: 'peer1', name: 'Home', version: '0.2.6', build: 'old', installed: true });
    if (key === 'GET /mesh/api/projects') {
      if (project.hold?.state === 'pausing' && ++holdPolls >= 3) project.hold = { state: 'paused' };
      return send(200, [project]);
    }
    if (key === 'POST /mesh/api/projects/p1/hold') return (project.hold = { state: 'pausing' }), send(200, { ok: true });
    if (key === 'POST /mesh/api/projects/p1/unhold') return (project.hold = null), send(200, { ok: true });
    if (key === 'POST /mesh/api/system/self-update') {
      assert.equal(JSON.parse(body).from, 'https://github.com/badursun/SelfDrive/releases/latest/download');
      if (!refusedOnce) return (refusedOnce = true), send(400, { error: 'Çalışan ajanlar var (Gamechestrator/developer); önce projeleri duraklat' });
      return send(200, { state: 'running' });
    }
    if (key === 'GET /mesh/api/system/self-update')
      return send(200, { job: { state: 'running', step: 'indiriliyor' }, build: { commit: ++updateGets >= 3 ? 'newcommit' : 'old' } });
    send(404, { error: 'no' });
  });
});
await new Promise<void>((r) => fake.listen(0, '127.0.0.1', () => r()));
const port = (fake.address() as any).port;
writeFileSync(join(home, 'peers.json'), JSON.stringify([{ id: 'peer1', name: 'Home', url: `http://127.0.0.1:${port}`, via: 'tailscale', token: 'tok', grant: 'x', addedAt: 1 }]));

const db = await import('../../server/db.ts');
const mesh = await import('../../server/mesh.ts');
const rc = await import('../../server/releaseCheck.ts');
const { build } = await import('../../server/selfUpdate.ts');

test.after(() => fake.close());

test('compareVersions orders dotted versions numerically', () => {
  assert.equal(rc.compareVersions('0.2.10', '0.2.9'), 1);
  assert.equal(rc.compareVersions('0.2.7', '0.2.7'), 0);
  assert.equal(rc.compareVersions('0.2.7', '0.3.0'), -1);
  assert.equal(rc.compareVersions('1.0', '1.0.0'), 0);
  assert.equal(rc.compareVersions('0.3.0-rc1', '0.2.9'), 1);
});

test('banner: shown for a newer release, hidden by "later" for a day and by "skip" until the next release', () => {
  const cur = build().version;
  rc.setLatestForTest({ version: cur, commit: 'same', notes: '', url: '' });
  assert.equal(rc.releaseView().newer, false);
  assert.equal(rc.releaseView().banner, false, 'control: nothing newer, no banner');

  rc.setLatestForTest({ version: '99.0.0', commit: 'c99', notes: '- notes', url: 'u' });
  let v = rc.releaseView();
  assert.equal(v.newer, true);
  assert.equal(v.banner, true);
  v = rc.dismiss('later');
  assert.equal(v.banner, false);
  assert.ok(v.snoozeUntil! > Date.now() + 23 * 3600_000);
  db.kv.set('releaseNotice', {});
  assert.equal(rc.dismiss('skip').banner, false);
  rc.setLatestForTest({ version: '99.0.1', commit: 'c991', notes: '', url: '' });
  assert.equal(rc.releaseView().banner, true, 'a newer release than the skipped one shows again');
  // turned off in the settings: no banner
  db.globalSettings.set({ ...db.globalSettings.get(), updateCheck: false });
  assert.equal(rc.releaseView().banner, false);
  db.globalSettings.set({ ...db.globalSettings.get(), updateCheck: true });
  db.kv.set('releaseNotice', {});
});

test('a paired machine behind the release: paused, updated, back on the new build, resumed', async () => {
  rc.setLatestForTest({ version: '99.0.0', commit: 'newcommit', notes: '', url: '' });
  await mesh.checkPeers();
  const outdated = rc.releaseView().peers;
  assert.deepEqual(outdated.map((p) => [p.id, p.version, p.canUpdate]), [['peer1', '0.2.6', true]]);

  rc.peerSafeUpdate('peer1');
  assert.throws(() => rc.peerSafeUpdate('peer1'), /zaten sürüyor|already running/);
  for (let i = 0; i < 300 && rc.releaseView().peerJobs.peer1?.state === 'running'; i++) await new Promise((r) => setTimeout(r, 20));
  const job = rc.releaseView().peerJobs.peer1;
  assert.equal(job.state, 'done', job.error);

  const order = calls.filter((c) => !c.endsWith('/mesh/hello') && c !== 'GET /mesh/api/projects');
  const holdAt = order.indexOf('POST /mesh/api/projects/p1/hold');
  const firstUpdate = order.indexOf('POST /mesh/api/system/self-update');
  const unholdAt = order.indexOf('POST /mesh/api/projects/p1/unhold');
  assert.ok(holdAt >= 0 && holdAt < firstUpdate, 'paused before the update');
  assert.equal(order.filter((c) => c === 'POST /mesh/api/system/self-update').length, 2, 'retried once after "agents busy"');
  assert.ok(holdPolls >= 3, 'waited for the project to settle');
  assert.ok(unholdAt > firstUpdate, 'resumed after it came back');
  assert.equal(project.hold, null);
});

test('a failed update inside a safe restart leaves no restart plan and no stuck state', async () => {
  const { existsSync } = await import('node:fs');
  const { safeRestart, updateState } = await import('../../server/safeRestart.ts');
  await assert.rejects(safeRestart({ restart: async () => { throw new Error('download failed'); } }), /download failed/);
  assert.equal(updateState().phase, 'idle');
  assert.match(updateState().detail, /download failed/);
  assert.equal(existsSync(join(home, 'restart-plan.json')), false);
});
