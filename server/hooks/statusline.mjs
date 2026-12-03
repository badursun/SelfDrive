// Claude Code status line for SelfDrive-launched sessions: forwards the JSON to the daemon, prints a short line.
const url = process.argv[2];
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', async () => {
  let data = {};
  try {
    data = JSON.parse(input);
  } catch {}
  try {
    await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: input, signal: AbortSignal.timeout(1500) });
  } catch {}
  const model = data?.model?.display_name ?? '';
  const pct = data?.context_window?.used_percentage;
  process.stdout.write(`SelfDrive · ${model}${typeof pct === 'number' ? ` · ctx ${Math.round(pct)}%` : ''}`);
});
