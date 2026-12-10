import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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

test('skipping an outdated peer notice survives a peer-list reorder', async () => {
  const peers = [
    { id: 'order-a', name: 'A', via: 'tailscale', token: 'tok-order-a', grant: 'x', addedAt: 3 },
    { id: 'order-b', name: 'B', via: 'tailscale', token: 'tok-order-b', grant: 'x', addedAt: 4 },
  ];
  const server = createServer((req, res) => {
    const id = req.headers['x-selfdrive-peer'] === 'tok-order-a' ? 'order-a' : req.headers['x-selfdrive-peer'] === 'tok-order-b' ? 'order-b' : null;
    res.writeHead(id ? 200 : 401, { 'content-type': 'application/json' });
    res.end(JSON.stringify(id ? { selfdrive: true, proto: 1, id, name: id, version: '0.2.0', build: 'old', installed: true } : { error: 'unauthorized' }));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const orderPort = (server.address() as { port: number }).port;
  for (const p of peers) p.url = `http://127.0.0.1:${orderPort}`;
  const peersFile = join(home, 'peers.json');
  const original = readFileSync(peersFile, 'utf8');
  const write = (list: typeof peers) => writeFileSync(peersFile, JSON.stringify(list, null, 2), { mode: 0o600 });
  try {
    rc.setLatestForTest({ version: rc.releaseView().current.version, commit: 'same', notes: '', url: '' });
    db.kv.set('releaseNotice', {});
    write(peers);
    await mesh.checkPeers();
    assert.equal(rc.releaseView().peers.length, 2, 'control: both outdated peers are visible');
    assert.equal(rc.releaseView().banner, true, 'control: the peer notice is visible before skip');
    assert.equal(rc.dismiss('skip').banner, false, 'skip hides the current peer notice');

    write([peers[1], peers[0]]);
    await mesh.checkPeers();
    const view = rc.releaseView();
    assert.equal(view.peers.length, 2, 'the same two peers remain outdated');
    assert.equal(view.banner, false, 'reordering the same peers must not re-show a skipped notice');
  } finally {
    writeFileSync(peersFile, original, { mode: 0o600 });
    server.closeAllConnections();
    server.close();
  }
});

test('no peer update is offered when no newer source can be served', async () => {
  db.globalSettings.set({ ...db.globalSettings.get(), updateCheck: true });
  db.kv.set('releaseNotice', {});
  await mesh.checkPeers();

  rc.setLatestForTest({ version: '99.0.0', commit: 'newcommit', notes: '', url: '' });
  let v = rc.releaseView();
  assert.equal(v.peers.length, 1, 'control: a peer behind the published release is offered');
  assert.equal(v.peers[0].canUpdate, true, 'control: a reachable installed peer can update');

  // This is a source checkout with no release bundle: GitHub is the only source, and the peer already has it.
  rc.setLatestForTest({ version: '0.2.6', commit: 'oldcommit', notes: '', url: '' });
  v = rc.releaseView();
  assert.equal(v.newer, false, 'control: the published release is not newer than this checkout');
  assert.equal(v.peers.length, 0, 'no peer update may be offered without a newer source');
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

test('a failed peer resume is reported instead of marking the update done', async () => {
  const targetCommit = 'resumecommit';
  const projects: Record<string, { id: string; name: string; running: boolean; hold: { state: string } | null }> = {
    'p-control': { id: 'p-control', name: 'Control', running: true, hold: null },
    'p-target': { id: 'p-target', name: 'Target', running: true, hold: null },
  };
  const polls: Record<string, number> = { 'p-control': 0, 'p-target': 0 };
  const gets: Record<string, number> = { 'p-control': 0, 'p-target': 0 };
  const unholds: Record<string, number> = { 'p-control': 0, 'p-target': 0 };
  const tokenPeer: Record<string, string> = { 'tok-control': 'p-control', 'tok-fail': 'p-target' };
  const send = (res: any, code: number, value: unknown) => (res.writeHead(code, { 'content-type': 'application/json' }), res.end(JSON.stringify(value)));
  const resumeServer = createServer((req, res) => {
    const pid = tokenPeer[String(req.headers['x-selfdrive-peer'] ?? '')];
    if (!pid) return send(res, 401, { error: 'unauthorized' });
    const pr = projects[pid];
    const key = req.url ?? '';
    if (key === '/mesh/hello') return send(res, 200, { selfdrive: true, proto: 1, id: pid === 'p-control' ? 'resume-ok' : 'resume-fail', name: pr.name, version: '99.0.0', build: targetCommit, installed: true });
    if (key === '/mesh/api/projects') {
      if (pr.hold?.state === 'pausing' && ++polls[pid] >= 3) pr.hold = { state: 'paused' };
      return send(res, 200, Object.values(projects));
    }
    const hold = key.match(/^\/mesh\/api\/projects\/([^/]+)\/hold$/);
    if (hold && req.method === 'POST') return (pr.hold = { state: 'pausing' }), send(res, 200, { ok: true });
    const unhold = key.match(/^\/mesh\/api\/projects\/([^/]+)\/unhold$/);
    if (unhold && req.method === 'POST') {
      unholds[pid]++;
      if (pid === 'p-target') return send(res, 500, { error: 'resume refused' });
      pr.hold = null;
      return send(res, 200, { ok: true });
    }
    if (key === '/mesh/api/system/self-update' && req.method === 'POST') return send(res, 200, { state: 'running' });
    if (key === '/mesh/api/system/self-update' && req.method === 'GET') {
      const commit = ++gets[pid] >= 2 ? targetCommit : 'old';
      return send(res, 200, { job: { state: 'running', step: 'updating' }, build: { commit } });
    }
    send(res, 404, { error: 'no' });
  });
  await new Promise<void>((ok) => resumeServer.listen(0, '127.0.0.1', ok));
  const port = (resumeServer.address() as { port: number }).port;
  const peersFile = join(home, 'peers.json');
  const originalPeers = readFileSync(peersFile, 'utf8');
  const settle = async (id: string) => {
    for (let i = 0; i < 400; i++) {
      const job = rc.releaseView().peerJobs[id];
      if (job && job.state !== 'running') return job;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error(`peer job ${id} did not settle`);
  };
  try {
    writeFileSync(
      peersFile,
      JSON.stringify([
        ...JSON.parse(originalPeers),
        { id: 'resume-ok', name: 'Control', url: `http://127.0.0.1:${port}`, via: 'tailscale', token: 'tok-control', grant: 'x', addedAt: 3 },
        { id: 'resume-fail', name: 'Target', url: `http://127.0.0.1:${port}`, via: 'tailscale', token: 'tok-fail', grant: 'x', addedAt: 4 },
      ]),
    );
    rc.setLatestForTest({ version: '99.0.0', commit: targetCommit, notes: '', url: '' });

    rc.peerSafeUpdate('resume-ok');
    const control = await settle('resume-ok');
    assert.equal(control.state, 'done', control.error);
    assert.equal(projects['p-control'].hold, null, 'control: a successful resume clears the hold');

    rc.peerSafeUpdate('resume-fail');
    const job = await settle('resume-fail');
    assert.equal(job.state, 'error', 'a failed resume must not be reported as done');
    assert.match(job.error ?? '', /resume refused/, 'the failure must name the resume error');
    assert.equal(projects['p-target'].hold?.state, 'paused', 'the failed resume leaves the peer project paused');
    assert.ok(unholds['p-target'] >= 1, 'resume must be attempted');
  } finally {
    writeFileSync(peersFile, originalPeers);
    resumeServer.closeAllConnections();
    resumeServer.close();
  }
});

test('a peer update error is reported even when the target build is already present', async () => {
  const targetCommit = 'errorcommit';
  const mode = { value: 'control' };
  const state = { hold: null as null | { state: string }, gets: 0 };
  const send = (res: any, code: number, value: unknown) => (res.writeHead(code, { 'content-type': 'application/json' }), res.end(JSON.stringify(value)));
  const server = createServer((req, res) => {
    const key = req.url ?? '';
    if (key === '/mesh/hello') return send(res, 200, { selfdrive: true, proto: 1, id: 'peer-error', name: 'Error Peer', version: '99.0.0', build: targetCommit, installed: true });
    if (key === '/mesh/api/projects') {
      if (state.hold?.state === 'pausing') state.hold = { state: 'paused' };
      return send(res, 200, [{ id: 'p1', name: 'Project', running: true, hold: state.hold }]);
    }
    if (key === '/mesh/api/projects/p1/hold') return (state.hold = { state: 'pausing' }), send(res, 200, { ok: true });
    if (key === '/mesh/api/projects/p1/unhold') return (state.hold = null), send(res, 200, { ok: true });
    if (key === '/mesh/api/system/self-update' && req.method === 'POST') return send(res, 200, { state: 'running' });
    if (key === '/mesh/api/system/self-update' && req.method === 'GET') {
      state.gets++;
      if (mode.value === 'control') {
        const ready = state.gets >= 2;
        return send(res, 200, { job: ready ? { state: 'restarting', step: 'restarting' } : { state: 'running', step: 'updating' }, build: { commit: ready ? targetCommit : 'old' } });
      }
      return send(res, 200, { job: { state: 'error', step: 'failed', error: 'switch failed' }, build: { commit: targetCommit } });
    }
    return send(res, 404, { error: 'no' });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as { port: number }).port;
  const peersFile = join(home, 'peers.json');
  const originalPeers = readFileSync(peersFile, 'utf8');
  const settle = async () => {
    for (let i = 0; i < 400; i++) {
      const job = rc.releaseView().peerJobs['peer-error'];
      if (job && job.state !== 'running') return job;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error('peer error job did not settle');
  };
  try {
    writeFileSync(
      peersFile,
      JSON.stringify([...JSON.parse(originalPeers), { id: 'peer-error', name: 'Error Peer', url: `http://127.0.0.1:${port}`, via: 'tailscale', token: 'tok-error', grant: 'x', addedAt: 5 }]),
    );
    rc.setLatestForTest({ version: '99.0.0', commit: targetCommit, notes: '', url: '' });

    rc.peerSafeUpdate('peer-error');
    const control = await settle();
    assert.equal(control.state, 'done', control.error);
    assert.equal(state.hold, null, 'control: successful update resumes the peer');

    state.hold = null;
    state.gets = 0;
    mode.value = 'target';
    rc.peerSafeUpdate('peer-error');
    const job = await settle();
    assert.equal(job.state, 'error', 'a peer-reported error must fail the update even if the build commit matches');
    assert.match(job.error ?? '', /switch failed/, 'the peer error must be reported');
  } finally {
    writeFileSync(peersFile, originalPeers);
    server.closeAllConnections();
    server.close();
  }
});

test('a failed update inside a safe restart leaves no restart plan and no stuck state', async () => {
  const { existsSync } = await import('node:fs');
  const { safeRestart, updateState } = await import('../../server/safeRestart.ts');
  await assert.rejects(safeRestart({ restart: async () => { throw new Error('download failed'); } }), /download failed/);
  assert.equal(updateState().phase, 'idle');
  assert.match(updateState().detail, /download failed/);
  assert.equal(existsSync(join(home, 'restart-plan.json')), false);
});

test('a local release is not offered to a peer when the mesh cannot serve it', async () => {
  const { existsSync, mkdirSync, rmSync } = await import('node:fs');
  const server = createServer((req, res) => {
    if (req.headers['x-selfdrive-peer'] !== 'tok-mesh-off') return (res.writeHead(401), res.end('{}'));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ selfdrive: true, proto: 1, id: 'mesh-off', name: 'Mesh Off', version: '0.2.9', installed: true }));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const peersFile = join(home, 'peers.json');
  const nodeFile = join(home, 'node.json');
  const bundle = join(home, 'releases', 'mesh-off-bundle');
  const originalPeers = readFileSync(peersFile, 'utf8');
  const originalNode = existsSync(nodeFile) ? readFileSync(nodeFile, 'utf8') : null;
  try {
    mkdirSync(join(home, 'releases'), { recursive: true });
    mkdirSync(bundle, { recursive: true });
    writeFileSync(join(bundle, 'manifest.json'), JSON.stringify({ name: 'selfdrive', version: '0.2.10', commit: 'mesh-off-commit', builtAt: Date.now() + 60_000, node: { version: 'v24', files: {} }, bundles: {} }));
    writeFileSync(peersFile, JSON.stringify([{ id: 'mesh-off', name: 'Mesh Off', url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, via: 'tailscale', token: 'tok-mesh-off', grant: 'x', addedAt: 9 }]));
    mesh.saveNode({ enabled: false, publicUrl: null });
    await mesh.checkPeers();
    rc.setLatestForTest({ version: '0.2.9', commit: 'public', notes: '', url: '' });
    assert.deepEqual(rc.releaseView().peers, [], 'a disabled mesh cannot advertise its local bundle');

    mesh.saveNode({ enabled: true, publicUrl: 'https://here.example.com' });
    const peers = rc.releaseView().peers;
    assert.deepEqual(peers.map((p) => p.id), ['mesh-off'], 'control: an enabled mesh serves the local bundle');
    assert.equal(peers[0].canUpdate, true);
  } finally {
    writeFileSync(peersFile, originalPeers, { mode: 0o600 });
    if (originalNode === null) rmSync(nodeFile, { force: true });
    else writeFileSync(nodeFile, originalNode, { mode: 0o600 });
    rmSync(bundle, { recursive: true, force: true });
    server.closeAllConnections();
    server.close();
  }
});
