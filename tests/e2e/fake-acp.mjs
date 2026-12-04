// Minimal ACP agent for SelfDrive end-to-end tests. "fail": every prompt errors with an overload; "ok": answers.
import { appendFileSync } from 'node:fs';
import readline from 'node:readline';
const mode = process.argv[2] ?? 'ok';
const log = (o) => appendFileSync(process.env.FAKE_LOG ?? '/dev/null', JSON.stringify({ mode, ...o }) + '\n');
const send = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.method === 'initialize') return send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false, mcpCapabilities: { http: false } } } });
  if (m.method === 'session/new') return send({ id: m.id, result: { sessionId: `s-${mode}-${Date.now()}` } });
  if (m.method === 'session/prompt') {
    const text = m.params?.prompt?.map((p) => p.text).join('') ?? '';
    log({ prompt: text.slice(-1500) });
    if (mode === 'fail') return send({ id: m.id, error: { code: -32000, message: 'API Error: 529 overloaded_error' } });
    send({ method: 'session/update', params: { sessionId: m.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `(${mode}) aldım: ${text.slice(-80).replace(/\s+/g, ' ')}` } } } });
    return send({ id: m.id, result: { stopReason: 'end_turn' } });
  }
  if (m.id !== undefined) send({ id: m.id, result: {} });
});
