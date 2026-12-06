import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';

// loginState spawns the CLI and reads config, so this test owns its data folder and fake binary.
const home = mkdtempSync(join(tmpdir(), 'sd-tools-'));
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

const { loginState, runTool } = await import('../../server/tools.ts');

const bin = join(home, 'fake-codex');
writeFileSync(bin, '#!/bin/sh\nprintf "%s\\n" "${SD_FAKE_CODEX_OUT:-}"\n');
chmodSync(bin, 0o755);
const opencodeBin = join(home, 'fake-opencode');
writeFileSync(opencodeBin, '#!/bin/sh\nprintf "%s\\n" "${SD_FAKE_OPENCODE_OUT:-}"\n');
chmodSync(opencodeBin, 0o755);

const status = (output: string) => {
  process.env.SD_FAKE_CODEX_OUT = output;
  return loginState('codex', bin);
};
const opencodeStatus = (output: string) => {
  process.env.SD_FAKE_OPENCODE_OUT = output;
  return loginState('opencode', opencodeBin);
};

test('Codex login status treats "not logged in" as signed out', async () => {
  const control = await status('Logged in');
  assert.equal(control.loggedIn, true, `control: ${control.detail}`);

  const signedOut = await status('Not logged in');
  assert.equal(signedOut.loggedIn, false, `output: ${signedOut.detail}`);

  const unknown = await status('No credentials found');
  assert.equal(unknown.loggedIn, null, `unknown output: ${unknown.detail}`);
});

test('a failed status command with unrecognized output stays unknown', async () => {
  const signedOutBin = join(home, 'fake-codex-signed-out-error');
  writeFileSync(signedOutBin, "#!/bin/sh\nprintf '%s\\n' 'Not logged in'\nexit 1\n");
  chmodSync(signedOutBin, 0o755);
  const unknownBin = join(home, 'fake-codex-unknown-error');
  writeFileSync(unknownBin, "#!/bin/sh\nprintf '%s\\n' \"error: unrecognized status flag '--json'\"\nexit 1\n");
  chmodSync(unknownBin, 0o755);

  const signedOut = await loginState('codex', signedOutBin);
  assert.equal(signedOut.loggedIn, false, `control: an explicit signed-out error must stay false (${signedOut.detail})`);

  const unknown = await loginState('codex', unknownBin);
  assert.equal(unknown.loggedIn, null, `unrecognized error output must stay unknown (${unknown.detail})`);
});

test('opencode login status treats "No credentials stored" as signed out', async () => {
  const control = await opencodeStatus('opencode: Anthropic OAuth (stored)');
  assert.equal(control.loggedIn, true, `control: ${control.detail}`);

  const signedOut = await opencodeStatus('No credentials stored');
  assert.equal(signedOut.loggedIn, false, `output: ${signedOut.detail}`);

  const noApi = await opencodeStatus('No API keys stored');
  assert.equal(noApi.loggedIn, false, `output: ${noApi.detail}`);
});

test('a failed npm spawn settles a tool job once and keeps the spawn cause', async () => {
  const fakeBin = join(home, 'fake-npm-bin');
  mkdirSync(fakeBin, { recursive: true });
  const npm = join(fakeBin, 'npm');
  const execPath = Object.getOwnPropertyDescriptor(process, 'execPath')!;
  const path = process.env.PATH;
  Object.defineProperty(process, 'execPath', { value: join(fakeBin, 'node'), configurable: true });
  const settled = async (job: { state: string }) => {
    for (let i = 0; i < 100 && job.state === 'running'; i++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 60));
  };
  try {
    writeFileSync(npm, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    chmodSync(npm, 0o755);
    const control = runTool('claude', 'uninstall');
    await settled(control);
    assert.equal(control.state, 'ok', `control job state: ${control.state}`);

    unlinkSync(npm);
    process.env.PATH = ''; // no system npm fallback for the missing binary
    let calls = 0;
    const job = runTool('codex', 'uninstall', () => calls++);
    await settled(job);
    assert.equal(job.state, 'error', `job state: ${job.state}`);
    assert.equal(calls, 1, `completion callback count: ${calls}`);
    assert.match(job.error ?? '', /ENOENT|spawn/i, `job error lost the spawn cause: ${job.error}`);
  } finally {
    Object.defineProperty(process, 'execPath', execPath);
    if (path === undefined) delete process.env.PATH;
    else process.env.PATH = path;
  }
});

test('concurrent tool installs use independent npm caches', async () => {
  const fakeBin = join(home, 'cache-race-bin');
  mkdirSync(fakeBin, { recursive: true });
  writeFileSync(join(fakeBin, 'node'), '');
  const npm = join(fakeBin, 'npm');
  writeFileSync(
    npm,
    `#!/bin/sh
args="$*"
case "$args" in
  view*) echo '{}'; exit 0 ;;
esac
cache=""
next_cache=0
for a in "$@"; do
  if [ "$next_cache" = "1" ]; then cache="$a"; next_cache=0; continue; fi
  case "$a" in
    --cache=*) cache=\${a#--cache=} ;;
    --cache) next_cache=1 ;;
  esac
done
mkdir -p "$cache" "$OBS_DIR"
case "$args" in
  *codex*)
    touch "$OBS_DIR/codex-started"
    if [ "$OBS_RACE" = "1" ]; then
      i=0
      while [ -d "$cache" ] && [ "$i" -lt 200 ]; do sleep 0.02; i=$((i + 1)); done
      if [ ! -d "$cache" ]; then echo removed > "$OBS_DIR/saw-removal"; fi
    fi
    ;;
  *claude*)
    touch "$OBS_DIR/claude-started"
    i=0
    while [ ! -f "$OBS_DIR/codex-started" ] && [ "$i" -lt 200 ]; do sleep 0.02; i=$((i + 1)); done
    ;;
esac
exit 0
`,
    { mode: 0o755 },
  );
  chmodSync(npm, 0o755);

  const obs = join(home, 'cache-race-obs');
  const resetObs = () => {
    rmSync(obs, { recursive: true, force: true });
    mkdirSync(obs, { recursive: true });
  };
  const settled = async (job: { state: string }) => {
    for (let i = 0; i < 300 && job.state === 'running'; i++) await new Promise((r) => setTimeout(r, 20));
    assert.notEqual(job.state, 'running', `job did not settle: ${job.state}`);
  };

  const execPath = Object.getOwnPropertyDescriptor(process, 'execPath')!;
  const oldObs = process.env.OBS_DIR;
  const oldRace = process.env.OBS_RACE;
  Object.defineProperty(process, 'execPath', { value: join(fakeBin, 'node'), configurable: true });
  process.env.OBS_DIR = obs;
  process.env.OBS_RACE = '0';
  try {
    resetObs();
    const control = runTool('codex', 'install');
    await settled(control);
    assert.equal(control.state, 'ok', `control job state: ${control.state}`);
    assert.equal(existsSync(join(obs, 'saw-removal')), false, 'control: single install must not see its cache removed');

    resetObs();
    process.env.OBS_RACE = '1';
    const claude = runTool('claude', 'install');
    const codex = runTool('codex', 'install');
    await Promise.all([settled(claude), settled(codex)]);
    assert.equal(existsSync(join(obs, 'saw-removal')), false, 'a running install saw its npm cache deleted by another job');
  } finally {
    Object.defineProperty(process, 'execPath', execPath);
    if (oldObs === undefined) delete process.env.OBS_DIR;
    else process.env.OBS_DIR = oldObs;
    if (oldRace === undefined) delete process.env.OBS_RACE;
    else process.env.OBS_RACE = oldRace;
  }
});

test('a tool job force-kills npm that ignores SIGTERM', async () => {
  const fakeBin = join(home, 'timeout-bin');
  mkdirSync(fakeBin, { recursive: true });
  writeFileSync(join(fakeBin, 'node'), '');
  const npm = join(fakeBin, 'npm');
  writeFileSync(npm, "#!/bin/sh\ntrap '' TERM\nwhile :; do sleep 0.05; done\n", { mode: 0o755 });
  chmodSync(npm, 0o755);

  const execPath = Object.getOwnPropertyDescriptor(process, 'execPath')!;
  const settle = async (ms = 500) => {
    const until = performance.now() + ms;
    while (performance.now() < until) await new Promise((r) => setImmediate(r));
  };
  Object.defineProperty(process, 'execPath', { value: join(fakeBin, 'node'), configurable: true });
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const job = runTool('codex', 'uninstall');
    await settle();
    assert.equal(job.state, 'running', 'setup: the hung npm process starts the job');

    mock.timers.tick(10 * 60_000);
    await settle();
    assert.equal(job.state, 'running', 'SIGTERM alone does not stop a process that ignores it');

    mock.timers.tick(5000);
    await settle();
    assert.notEqual(job.state, 'running', 'a tool job must settle after the SIGKILL escalation');
    assert.equal(job.state, 'error', 'a killed npm process must finish as an error');
  } finally {
    mock.timers.tick(10 * 60_000 + 5000);
    mock.timers.reset();
    Object.defineProperty(process, 'execPath', execPath);
  }
});
