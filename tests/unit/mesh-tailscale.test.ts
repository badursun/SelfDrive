import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { test } from 'node:test';

test('Tailscale installed after a negative probe is detected on the next check', async () => {
  const home = mkdtempSync(join(tmpdir(), 'sd-mesh-tailscale-'));
  process.env.SELFDRIVE_HOME = home;
  process.env.SELFDRIVE_PORT = '4391';

  const require = createRequire(import.meta.url);
  const cp = require('node:child_process');
  const realExecFile = cp.execFile;
  let installed = false;
  const status = JSON.stringify({
    BackendState: 'Running',
    Self: { TailscaleIPs: ['100.64.0.1'], DNSName: 'node.ts.net.' },
    Peer: {},
  });
  const missing = (file: unknown) => {
    const e: any = new Error(`spawn ${String(file)} ENOENT`);
    e.code = 'ENOENT';
    return e;
  };
  const fakeExecFile = ((file: unknown, _args: unknown, opts: unknown, cb: unknown) => {
    const done = typeof opts === 'function' ? (opts as (e?: unknown, out?: string, err?: string) => void) : (cb as (e?: unknown, out?: string, err?: string) => void | undefined);
    if (!installed) done?.(missing(file));
    else done?.(null, status, '');
    return {};
  }) as any;
  fakeExecFile[promisify.custom] = async (file: unknown) => {
    if (!installed) throw missing(file);
    return { stdout: status, stderr: '' };
  };
  cp.execFile = fakeExecFile;
  syncBuiltinESMExports();

  const meshUrl = new URL('../../server/mesh.ts', import.meta.url).href;
  try {
    const mesh: typeof import('../../server/mesh.ts') = await import(meshUrl);
    const before = await mesh.tailscale();
    assert.equal(before.installed, false, 'control: an absent CLI reports not installed');

    installed = true;
    const after = await mesh.tailscale();
    assert.equal(after.installed, true, 'an install after the first probe must be detected');
    assert.equal(after.ip, '100.64.0.1', 'the tailnet IP must become available');

    // Control: a fresh module with the same mocked CLI succeeds from the first probe.
    const fresh: typeof import('../../server/mesh.ts') = await import(`${meshUrl}?control=1`);
    const control = await fresh.tailscale();
    assert.equal(control.installed, true, 'control: the mocked CLI works on a fresh module');
  } finally {
    cp.execFile = realExecFile;
    syncBuiltinESMExports();
    rmSync(home, { recursive: true, force: true });
  }
});
