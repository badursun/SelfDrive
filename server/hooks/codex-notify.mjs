// Codex `notify` program: Codex runs it with a JSON payload as the last argument after each turn.
// argv: <selfdrive hook url> [user's own notify command…] <payload>
// The user's own notify (e.g. Codex Computer Use) still runs, with the same payload.
import { spawn } from 'node:child_process';
const args = process.argv.slice(2);
const url = args[0];
const payload = args[args.length - 1] ?? '{}';
const chained = args.slice(1, -1);
if (chained.length) {
  try {
    const chainedChild = spawn(chained[0], [...chained.slice(1), payload], { stdio: 'ignore', detached: true });
    // A broken user notify command must not emit an unhandled 'error' and kill this hook before POSTing.
    chainedChild.on('error', () => {});
    chainedChild.unref();
  } catch {}
}
try {
  await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: payload, signal: AbortSignal.timeout(3000) });
} catch {}
