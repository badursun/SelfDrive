import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const installer = join(root, 'scripts', 'install.sh');

const platform = (() => {
  if (process.platform === 'darwin' && process.arch === 'arm64') return { target: 'darwin', key: 'darwin_arm64' };
  if (process.platform === 'darwin' && process.arch === 'x64') return { target: 'darwin', key: 'darwin_x64' };
  if (process.platform === 'linux' && process.arch === 'x64') return { target: 'linux-x64', key: 'linux_x64' };
  if (process.platform === 'linux' && process.arch === 'arm64') return { target: 'linux-arm64', key: 'linux_arm64' };
  return null;
})();

test('installer preserves special characters in SELFDRIVE_HOME', (t) => {
  if (!platform) return t.skip('unsupported platform');
  const base = mkdtempSync(join(tmpdir(), 'sd-installer-cli-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const release = join(base, 'release');
  const stage = join(release, 'stage', 'selfdrive', 'scripts');
  mkdirSync(stage, { recursive: true });
  writeFileSync(join(stage, 'selfdrive-cli.sh'), readFileSync(join(installer, '..', 'selfdrive-cli.sh')));
  execFileSync('tar', ['-czf', join(release, 'bundle.tar.gz'), '-C', join(release, 'stage'), 'selfdrive']);
  const sha = createHash('sha256').update(readFileSync(join(release, 'bundle.tar.gz'))).digest('hex');
  const tk = platform.target.replace(/-/g, '_');
  writeFileSync(
    join(release, 'manifest.env'),
    `VERSION=1.0.0\nCOMMIT=abc123\nNODE_VERSION=24.0.0\nBUNDLE_${tk}_FILE=bundle.tar.gz\nBUNDLE_${tk}_SHA=${sha}\n`,
  );

  const install = (name: string) => {
    const home = join(base, name);
    const nodeBin = join(home, 'runtime', 'node-v24.0.0', 'bin');
    mkdirSync(nodeBin, { recursive: true });
    writeFileSync(join(nodeBin, 'node'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(nodeBin, 'node'), 0o755);
    const env = {
      ...process.env,
      HOME: base,
      SELFDRIVE_HOME: home,
      SELFDRIVE_FROM: `file://${release}`,
      SELFDRIVE_NO_SERVICE: '1',
    };
    execFileSync('sh', [installer], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 });
    const cli = readFileSync(join(home, 'bin', 'selfdrive'), 'utf8');
    return { home, line: cli.split('\n').find((l) => l.startsWith('ENV_FILE="${ENV_FILE:-')) ?? '' };
  };

  const control = install('plain-home');
  assert.equal(control.line, `ENV_FILE="\${ENV_FILE:-${control.home}/install.env}"`, 'control: a plain folder must generate the correct CLI');

  const target = install('home&data');
  assert.equal(target.line, `ENV_FILE="\${ENV_FILE:-${target.home}/install.env}"`, 'an ampersand in SELFDRIVE_HOME must survive CLI generation');
});

test('installer sends a quoted machine name as valid pairing JSON', async (t) => {
  if (!platform) return t.skip('unsupported platform');
  const base = mkdtempSync(join(tmpdir(), 'sd-installer-name-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));

  // Minimal PATH: no systemctl/systemd service, so the installer starts the fake node in the background.
  const bin = join(base, 'bin');
  mkdirSync(bin, { recursive: true });
  const commands = ['sh', 'curl', 'tar', 'gzip', 'uname', 'mktemp', 'grep', 'cut', 'tr', 'mkdir', 'rm', 'mv', 'ln', 'readlink', 'cat', 'chmod', 'basename', 'dirname', 'head', 'sleep', 'nohup', 'sed', 'id', 'sha256sum', 'shasum'];
  for (const cmd of commands) {
    const found = (process.env.PATH ?? '').split(':').map((d) => join(d, cmd)).find((p) => {
      try {
        return readFileSync(p).length >= 0;
      } catch {
        return false;
      }
    });
    if (found) {
      try {
        symlinkSync(found, join(bin, cmd));
      } catch {}
    }
  }
  if (process.platform === 'darwin') writeFileSync(join(bin, 'launchctl'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });

  const release = join(base, 'release');
  const stage = join(release, 'stage', 'selfdrive', 'scripts');
  mkdirSync(stage, { recursive: true });
  writeFileSync(join(stage, 'selfdrive-cli.sh'), readFileSync(join(installer, '..', 'selfdrive-cli.sh')));
  execFileSync('tar', ['-czf', join(release, 'bundle.tar.gz'), '-C', join(release, 'stage'), 'selfdrive']);
  const sha = createHash('sha256').update(readFileSync(join(release, 'bundle.tar.gz'))).digest('hex');
  const tk = platform.target.replace(/-/g, '_');
  writeFileSync(
    join(release, 'manifest.env'),
    `VERSION=1.0.0\nCOMMIT=abc123\nNODE_VERSION=24.0.0\nBUNDLE_${tk}_FILE=bundle.tar.gz\nBUNDLE_${tk}_SHA=${sha}\n`,
  );

  const bodies: string[] = [];
  let readyAt = Infinity;
  let home = '';
  const server = createServer((req, res) => {
    if (req.url === '/api/auth/status' && Date.now() >= readyAt) {
      try {
        writeFileSync(join(home, 'local-token'), 'test-token-1234567890');
      } catch {}
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"configured":true}');
      return;
    }
    if (req.url === '/api/local/mesh/setup' && req.method === 'POST') {
      let raw = '';
      req.on('data', (d) => (raw += d));
      req.on('end', () => {
        bodies.push(raw);
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true,"paired":"peer"}');
      });
      return;
    }
    res.writeHead(503).end();
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as { port: number }).port;

  const install = async (label: string, name: string): Promise<string> => {
    home = join(base, label);
    const nodeBin = join(home, 'runtime', 'node-v24.0.0', 'bin');
    mkdirSync(nodeBin, { recursive: true });
    writeFileSync(join(nodeBin, 'node'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(nodeBin, 'node'), 0o755);
    bodies.length = 0;
    readyAt = Date.now() + 1200;
    const env = {
      ...process.env,
      HOME: base,
      PATH: bin,
      SELFDRIVE_HOME: home,
      SELFDRIVE_FROM: `file://${release}`,
      SELFDRIVE_PORT: String(port),
      SELFDRIVE_PAIR_URL: `http://127.0.0.1:${port}`,
      SELFDRIVE_PAIR_CODE: 'ABC-234',
      SELFDRIVE_NAME: name,
    };
    const child = spawn('sh', [installer], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const code = await new Promise<number | null>((ok) => child.once('close', ok));
    assert.equal(code, 0, `installer failed: ${out.slice(-800)}`);
    assert.equal(bodies.length, 1, 'expected one pairing POST');
    return bodies[0];
  };

  const control = await install('plain-name', 'Lab A');
  assert.equal(JSON.parse(control).name, 'Lab A', 'control: a plain machine name arrives intact');

  const target = await install('quoted-name', 'Lab "A"');
  assert.equal(JSON.parse(target).name, 'Lab "A"', 'a quoted machine name must be JSON-escaped in the pairing body');
});

test('installer handles a quoted SELFDRIVE_HOME in its launch command', async (t) => {
  if (!platform) return t.skip('unsupported platform');
  const base = mkdtempSync(join(tmpdir(), 'sd-installer-quoted-home-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));

  const bin = join(base, 'bin');
  mkdirSync(bin, { recursive: true });
  const commands = ['sh', 'curl', 'tar', 'gzip', 'uname', 'sha256sum', 'shasum', 'mktemp', 'grep', 'cut', 'tr', 'mkdir', 'rm', 'mv', 'ln', 'readlink', 'cat', 'chmod', 'basename', 'dirname', 'head', 'sleep', 'nohup', 'sed', 'id'];
  for (const cmd of commands) {
    const found = (process.env.PATH ?? '').split(':').map((d) => join(d, cmd)).find((p) => {
      try {
        return readFileSync(p).length >= 0;
      } catch {
        return false;
      }
    });
    if (found) {
      try {
        symlinkSync(found, join(bin, cmd));
      } catch {}
    }
  }
  // macOS installs a launchd agent; a stub keeps the test from touching the real one.
  if (process.platform === 'darwin') writeFileSync(join(bin, 'launchctl'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });

  const release = join(base, 'release');
  const stage = join(release, 'stage', 'selfdrive', 'scripts');
  mkdirSync(stage, { recursive: true });
  writeFileSync(join(stage, 'selfdrive-cli.sh'), readFileSync(join(installer, '..', 'selfdrive-cli.sh')));
  execFileSync('tar', ['-czf', join(release, 'bundle.tar.gz'), '-C', join(release, 'stage'), 'selfdrive']);
  const sha = createHash('sha256').update(readFileSync(join(release, 'bundle.tar.gz'))).digest('hex');
  const tk = platform.target.replace(/-/g, '_');
  writeFileSync(
    join(release, 'manifest.env'),
    `VERSION=1.0.0\nCOMMIT=abc123\nNODE_VERSION=24.0.0\nBUNDLE_${tk}_FILE=bundle.tar.gz\nBUNDLE_${tk}_SHA=${sha}\n`,
  );

  // First status request is the installer's "port in use" check; the launch loop sees the next one as up.
  let statusCalls = 0;
  const server = createServer((req, res) => {
    if (req.url === '/api/auth/status') {
      statusCalls++;
      if (statusCalls === 1) return res.writeHead(503).end();
      return res.writeHead(200, { 'content-type': 'application/json' }).end('{"configured":true}');
    }
    res.writeHead(404).end();
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as { port: number }).port;

  const install = (label: string) =>
    new Promise<{ status: number | null; stderr: string }>((ok) => {
      const home = join(base, label);
      const nodeBin = join(home, 'runtime', 'node-v24.0.0', 'bin');
      mkdirSync(nodeBin, { recursive: true });
      writeFileSync(join(nodeBin, 'node'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      statusCalls = 0;
      const env = {
        ...process.env,
        HOME: base,
        PATH: bin,
        SELFDRIVE_HOME: home,
        SELFDRIVE_FROM: `file://${release}`,
        SELFDRIVE_PORT: String(port),
      };
      for (const k of ['SELFDRIVE_NO_SERVICE', 'SELFDRIVE_PAIR_URL', 'SELFDRIVE_PAIR_CODE', 'SELFDRIVE_NAME']) delete env[k];
      const child = spawn('sh', [installer], { cwd: root, env, stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (d) => (stderr += d));
      const timer = setTimeout(() => child.kill('SIGKILL'), 30_000);
      child.once('close', (status) => {
        clearTimeout(timer);
        ok({ status, stderr: String(stderr).slice(-2000) });
      });
    });

  const control = await install('plain-home');
  assert.equal(control.status, 0, `control: a plain data folder must install; got ${control.status}\n${control.stderr}`);
  const target = await install("home'data");
  assert.equal(target.status, 0, `a quoted data folder must install; got ${target.status}\n${target.stderr}`);
});

test('installer escapes XML metacharacters in the launchd plist', async (t) => {
  if (typeof process.getuid === 'function' && process.getuid() === 0) return t.skip('launchd install test needs a normal user');
  const base = mkdtempSync(join(tmpdir(), 'sd-installer-plist-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));

  const bin = join(base, 'bin');
  mkdirSync(bin, { recursive: true });
  const fakeUname = join(bin, 'uname');
  writeFileSync(fakeUname, '#!/bin/sh\ncase "$1" in -s) echo Darwin ;; -m) echo arm64 ;; *) exec /usr/bin/uname "$@" ;; esac\n');
  chmodSync(fakeUname, 0o755);
  const fakeLaunchctl = join(bin, 'launchctl');
  writeFileSync(fakeLaunchctl, '#!/bin/sh\nexit 0\n');
  chmodSync(fakeLaunchctl, 0o755);

  const release = join(base, 'release');
  const stage = join(release, 'stage', 'selfdrive', 'scripts');
  mkdirSync(stage, { recursive: true });
  writeFileSync(join(stage, 'selfdrive-cli.sh'), readFileSync(join(installer, '..', 'selfdrive-cli.sh')));
  execFileSync('tar', ['-czf', join(release, 'bundle.tar.gz'), '-C', join(release, 'stage'), 'selfdrive']);
  const sha = createHash('sha256').update(readFileSync(join(release, 'bundle.tar.gz'))).digest('hex');
  writeFileSync(
    join(release, 'manifest.env'),
    `VERSION=1.0.0\nCOMMIT=abc123\nNODE_VERSION=24.0.0\nBUNDLE_darwin_FILE=bundle.tar.gz\nBUNDLE_darwin_SHA=${sha}\nNODE_darwin_arm64_FILE=node.tar.gz\nNODE_darwin_arm64_URL=file:///unused\nNODE_darwin_arm64_SHA=${sha}\n`,
  );

  let statusCalls = 0;
  const server = createServer((req, res) => {
    if (req.url === '/api/auth/status') {
      statusCalls++;
      if (statusCalls === 1) return res.writeHead(503).end();
      return res.writeHead(200, { 'content-type': 'application/json' }).end('{"configured":true}');
    }
    res.writeHead(404).end();
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as { port: number }).port;

  const install = (label: string) =>
    new Promise<string>((ok, fail) => {
      const home = join(base, label);
      const nodeBin = join(home, 'runtime', 'node-v24.0.0', 'bin');
      mkdirSync(nodeBin, { recursive: true });
      writeFileSync(join(nodeBin, 'node'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      statusCalls = 0;
      const env = {
        ...process.env,
        HOME: base,
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        SELFDRIVE_HOME: home,
        SELFDRIVE_FROM: `file://${release}`,
        SELFDRIVE_PORT: String(port),
        SELFDRIVE_NO_SERVICE: '',
      };
      const child = spawn('sh', [installer], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (out += d));
      const timer = setTimeout(() => child.kill('SIGKILL'), 30_000);
      child.once('close', (code) => {
        clearTimeout(timer);
        if (code !== 0) return fail(new Error(`installer failed (${code}): ${out.slice(-1200)}`));
        ok(readFileSync(join(base, 'Library', 'LaunchAgents', 'dev.selfdrive.daemon.plist'), 'utf8'));
      });
    });

  const controlHome = join(base, 'plain-plist');
  const control = await install('plain-plist');
  assert.ok(control.includes(`<string>${controlHome}</string>`), 'control: a plain path appears unchanged in the plist');

  const target = await install('plist&<data');
  const escaped = join(base, 'plist&amp;&lt;data');
  assert.ok(target.includes(`<string>${escaped}</string>`), 'XML metacharacters in SELFDRIVE_HOME must be escaped');
  assert.equal(target.includes(`<string>${join(base, 'plist&<data')}</string>`), false, 'raw XML metacharacters must not reach the plist');
});
