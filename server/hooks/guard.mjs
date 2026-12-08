// Codex PreToolUse hook: forwards the tool call to SelfDrive's destructive-command guard and prints its answer.
// The URL comes from the environment so this command line never changes: Codex trusts a hook by the hash of its
// definition, and a fixed command keeps that trust valid across agents, sessions and restarts.
const url = process.env.SELFDRIVE_GUARD_URL;
let input = '';
for await (const chunk of process.stdin) input += chunk;
if (url) {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: input || '{}', signal: AbortSignal.timeout(8000) });
    if (res.status === 200) process.stdout.write(await res.text());
  } catch {}
}
