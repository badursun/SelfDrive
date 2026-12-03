/**
 * Environment for spawned agents. If the daemon itself was started from inside an agent session
 * (e.g. a Claude Code terminal), that session's markers leak into children and change their behaviour:
 * Claude Code then runs as a "child session" and stops saving transcripts, which breaks resume.
 * Strip the per-session markers; keep real configuration (API keys, CLAUDE_CODE_USE_BEDROCK, ...).
 */
const SESSION_MARKERS = [
  /^AI_AGENT$/,
  /^CLAUDECODE$/,
  /^CLAUDE_PID$/,
  /^CLAUDE_EFFORT$/,
  /^CLAUDE_CODE_(ENTRYPOINT|EXECPATH|SSE_PORT)$/,
  /^CLAUDE_CODE_(SESSION|CHILD|MESSAGING)_/,
  /^CODEX_(THREAD_ID|SANDBOX|SANDBOX_NETWORK_DISABLED|MANAGED_BY_NPM|INTERNAL_ORIGINATOR_OVERRIDE)$/,
];

export function agentEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined || SESSION_MARKERS.some((re) => re.test(k))) continue;
    env[k] = v;
  }
  return { ...env, ...extra };
}
