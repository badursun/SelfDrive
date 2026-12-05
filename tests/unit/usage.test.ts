import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.SELFDRIVE_HOME = mkdtempSync(join(tmpdir(), 'sd-usage-'));
process.env.SELFDRIVE_PORT = '4391';

const { parseResetText, usageView } = await import('../../server/usage.ts');

const now = new Date('2026-12-04T13:00:00');
const at = (t: string) => {
  const ms = parseResetText(t, now);
  return ms ? new Date(ms).toString().slice(0, 21) : null;
};

test('a reset later today stays today', () => {
  assert.equal(at("You've hit your session limit · resets 3:45pm"), 'Fri Dec 04 2026 15:45');
});

test('a reset time already past means tomorrow', () => {
  assert.equal(at("You've hit your limit · resets 3am"), 'Sat Dec 05 2026 03:00');
  assert.equal(at('resets 11am'), 'Sat Dec 05 2026 11:00');
});

test('a weekday picks the next such day', () => {
  assert.equal(at("You've hit your weekly limit · resets Mon 12:00am"), 'Mon Dec 07 2026 00:00');
});

test('"try again at" is understood too', () => {
  assert.equal(at('try again at 9:05 AM'), 'Sat Dec 05 2026 09:05');
});

test('no time, no guess', () => {
  assert.equal(parseResetText('rate limited, please wait', now), null);
});

// ---------------- the usage poll (server/usage.ts pollCodex) ----------------
// The daemon writes to the codex CLI's stdin. When that CLI dies mid-poll, the write
// fails with EPIPE; an unhandled 'error' on that stream would take the whole daemon
// down (every project, every agent), not just the usage poll.
//
// The poll runs in a child process: a crash of the daemon is only observable as the
// child's exit code, and the child must not leave the poll's timers behind in the
// test runner (same pattern as tests/unit/report.test.ts).

const CHILD = `
  import { existsSync } from 'node:fs';
  const { startUsage, usageView } = await import(process.env.SD_USAGE_URL);
  startUsage();
  const marker = process.env.SD_MARKER;
  const deadline = Date.now() + 30000;
  while (!existsSync(marker) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  // the poll reached the CLI: give the failed write time to land
  await new Promise((r) => setTimeout(r, 2000));
  console.log('SURVIVED');
  console.log(JSON.stringify(usageView()));
  process.exit(0);
`;

/** A fake codex CLI on PATH: `body` is what it does after reading the initialize request. */
function fakeCli(name: string, body: string) {
  const dir = mkdtempSync(join(tmpdir(), 'sd-usage-cli-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  const marker = join(dir, 'polled');
  const script = join(bin, name);
  writeFileSync(script, `#!/bin/sh\nIFS= read -r _init\n: > "${marker}"\n${body}\nexec sleep 30\n`);
  chmodSync(script, 0o755);
  // the claude CLI is polled too: keep the harness off the real one
  const claude = join(bin, 'claude');
  writeFileSync(claude, '#!/bin/sh\nprintf \'{"loggedIn":true}\\n\'\n');
  chmodSync(claude, 0o755);
  return { dir, bin, marker };
}

/** Run the real usage poll in a child process and report what happened. */
function runPoll(cli: { bin: string; marker: string }) {
  const home = mkdtempSync(join(tmpdir(), 'sd-usage-home-'));
  const res = spawnSync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', CHILD],
    {
      cwd: process.cwd(),
      encoding: 'utf8',
      timeout: 60_000,
      env: {
        ...process.env,
        PATH: `${cli.bin}:${process.env.PATH ?? ''}`,
        SELFDRIVE_HOME: home,
        SELFDRIVE_PORT: '4391',
        // SD_USAGE_URL points the child at another copy of the module: that is how the
        // regression test is checked against the unfixed code without touching the tree.
        SD_USAGE_URL: process.env.SD_USAGE_URL ?? new URL('../../server/usage.ts', import.meta.url).href,
        SD_MARKER: cli.marker,
      },
    },
  );
  return { status: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
}

test('the usage poll survives a codex CLI that dies mid-poll', () => {
  // The CLI answers initialize, closes its stdin and goes quiet: the daemon's next
  // write to that stdin hits EPIPE.
  const cli = fakeCli('codex', `exec 0<&-\nprintf '{"id":1,"result":{}}\\n'`);
  const res = runPoll(cli);
  assert.equal(res.status, 0, `the daemon died on a dying codex CLI:\n${res.stderr.slice(0, 1200)}`);
  assert.match(res.stdout, /SURVIVED/, 'the poll never finished');
  assert.doesNotMatch(res.stderr, /EPIPE/, 'the failed write was not handled');
});

test('the usage poll records the limits of a well-behaved codex CLI', () => {
  const cli = fakeCli('codex', `printf '{"id":1,"result":{}}\\n'\nIFS= read -r _rate\nprintf '{"id":2,"result":{"rateLimits":{"primary":{"usedPercent":12}}}}\\n'`);
  const res = runPoll(cli);
  assert.equal(res.status, 0, `the daemon died on a healthy codex CLI:\n${res.stderr.slice(0, 1200)}`);
  assert.match(res.stdout, /SURVIVED/, 'the poll never finished');
  // the poll really ran and stored what the CLI reported
  const usage = JSON.parse(res.stdout.slice(res.stdout.indexOf('[')));
  const codex = usage.find((u: any) => u.provider === 'codex');
  assert.equal(codex?.windows?.[0]?.usedPercent, 12, `codex usage not recorded: ${res.stdout}`);
  // and the running daemon sees it too
  assert.equal(usageView().length, 0, 'the parent process must not have been polluted by the child');
});

test('the usage poll escalates to SIGKILL for a codex CLI that ignores SIGTERM', () => {
  // A hung app-server can install a SIGTERM handler that never gets to exit. The poll gives up after 20 s
  // and the next poll is five minutes away, so leaving that process behind leaks one per cycle.
  const dir = mkdtempSync(join(tmpdir(), 'sd-usage-stubborn-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  const pidFile = join(dir, 'codex.pid');
  writeFileSync(join(bin, 'codex'), `#!/bin/sh\ntrap '' TERM\necho $$ > "${pidFile}"\nwhile :; do sleep 1; done\n`);
  chmodSync(join(bin, 'codex'), 0o755);
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\nprintf \'{"loggedIn":true}\\n\'\n');
  chmodSync(join(bin, 'claude'), 0o755);

  const script = `
    import { existsSync, readFileSync } from 'node:fs';
    import { mock } from 'node:test';
    const realTimeout = setTimeout;
    const sleep = (ms) => new Promise((r) => realTimeout(r, ms));
    mock.timers.enable({ apis: ['setTimeout'] });
    let pid = 0;
    try {
      const { startUsage } = await import(process.env.SD_USAGE_URL);
      startUsage();
      mock.timers.tick(3000);
      const file = process.env.SD_PID_FILE;
      const t0 = Date.now();
      while (!existsSync(file) && Date.now() - t0 < 5000) await sleep(50);
      if (!existsSync(file)) throw new Error('setup: the fake codex did not start');
      pid = Number(readFileSync(file, 'utf8'));
      if (!(pid > 0)) throw new Error('setup: the fake codex wrote no pid');
      mock.timers.tick(20000); // the poll's 20 s timeout: SIGTERM only
      await sleep(250);
      mock.timers.tick(3000);  // the escalation window
      await sleep(600);
      let alive = true;
      try { process.kill(pid, 0); } catch { alive = false; }
      if (alive) throw new Error('FAIL: the abandoned poll process ' + pid + ' was left running');
      console.log('PASS: abandoned codex process is gone');
    } catch (e) {
      console.error(e.message);
      process.exit(1);
    } finally {
      if (pid) { try { process.kill(pid, 'SIGKILL'); } catch {} }
      mock.timers.reset();
    }
    process.exit(0);
  `;
  const home = mkdtempSync(join(tmpdir(), 'sd-usage-home-'));
  const res = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: process.cwd(),
    encoding: 'utf8',
    timeout: 30_000,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      SELFDRIVE_HOME: home,
      SELFDRIVE_PORT: '4391',
      SD_USAGE_URL: process.env.SD_USAGE_URL ?? new URL('../../server/usage.ts', import.meta.url).href,
      SD_PID_FILE: pidFile,
    },
  });
  try {
    assert.equal(res.status, 0, `the poll left a SIGTERM-ignoring process behind:\n${res.stderr?.slice(0, 1200)}`);
    assert.match(res.stdout ?? '', /PASS: abandoned codex process is gone/);
  } finally {
    if (existsSync(pidFile)) {
      try {
        process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL');
      } catch {}
    }
  }
});
