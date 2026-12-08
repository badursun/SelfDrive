import { browserMcp } from '../browserMcp.ts';
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { HOOK_DIR } from '../config.ts';
import { TOOLS_BIN } from '../tools.ts';
import type { AgentHost, AgentRuntime } from '../agents/base.ts';
import type { AgentConfig, ApprovalOption, PermissionOption } from '../types.ts';
import { CLAUDE_PLUGIN_DIR } from '../config.ts';
import { projectPluginDir } from '../skills.ts';
import { t } from '../i18n.ts';

/** Labels are the Turkish source text: `permLabel()` translates them for the interface language. */
export const CLAUDE_PERMISSIONS: PermissionOption[] = [
  { id: 'manual', label: 'Her defasında sor' },
  { id: 'acceptEdits', label: 'Düzenlemeleri kabul et' },
  { id: 'plan', label: 'Yalnızca plan' },
  { id: 'auto', label: 'Otomatik (sınıflandırıcı)' },
  { id: 'dontAsk', label: 'Sorma (listede olmayanı reddet)' },
  { id: 'bypassPermissions', label: 'İzinleri atla', dangerous: true },
];

/** Flags shared by the terminal (TUI) and chat (stream-json) launches. */
export function claudeCommonArgs(host: AgentHost, config: AgentConfig): string[] {
  const args: string[] = [];
  const browser = browserMcp();
  if (config.model) args.push('--model', config.model);
  if (config.effort) args.push('--effort', config.effort);
  if (config.permission === 'bypassPermissions') args.push('--dangerously-skip-permissions');
  else if (config.permission) args.push('--permission-mode', config.permission);
  args.push(
    '--mcp-config',
    JSON.stringify({ mcpServers: { selfdrive: { type: 'http', url: host.mcpUrl }, ...(browser ? { playwright: { type: 'stdio', ...browser } } : {}) } }),
    // SelfDrive's own tools, and the agent's own headless browser, never need a permission prompt.
    '--allowedTools',
    'mcp__selfdrive',
    ...(browser ? ['mcp__playwright'] : []),
    // Nobody may be at the terminal to answer an interactive question; ask the other agent instead.
    '--disallowedTools',
    'AskUserQuestion',
    '--plugin-dir',
    CLAUDE_PLUGIN_DIR,
    // The skills the user enabled for this project, as a second plugin.
    ...((dir) => (dir ? ['--plugin-dir', dir] : []))(projectPluginDir(host.project.id, host.project.settings.skills)),
    '--append-system-prompt',
    host.systemPrompt,
  );
  return args;
}

/** Claude keeps transcripts in ~/.claude/projects/<slug>/<session>.jsonl; --resume fails without one. */
export function claudeSessionExists(sessionId: string): boolean {
  const base = join(homedir(), '.claude', 'projects');
  try {
    return readdirSync(base).some((d) => existsSync(join(base, d, `${sessionId}.jsonl`)));
  } catch {
    return false;
  }
}

/** --resume when the transcript exists, otherwise a fresh --session-id (saved, not yet resumable). */
export function claudeSessionArgs(host: AgentHost, newId: string): string[] {
  const prev = host.session;
  if (prev?.resumable && claudeSessionExists(prev.sessionId)) {
    releaseBackgroundSession(host, prev.sessionId);
    return ['--resume', prev.sessionId];
  }
  if (prev?.resumable) host.onEvent('agent', `${host.role}: previous Claude session ${prev.sessionId.slice(0, 8)} has no transcript, starting a new one`);
  host.saveSession(newId, false);
  return ['--session-id', newId];
}

/**
 * Claude Code moves a session it is told to quit mid-work into its own background daemon instead of ending it.
 * `--resume` then refuses it ("That session is running in the background") and exits 1 at every start, so the
 * agent never comes back. The session is the agent's own: stop the background copy (its conversation is kept).
 * No such session → `claude stop` exits 1 at once; an older CLI without the command fails the same harmless way.
 */
function releaseBackgroundSession(host: AgentHost, sessionId: string) {
  // SelfDrive installs agent CLIs into its own tools folder; on a server that binary may not be on PATH.
  const managed = join(TOOLS_BIN, process.platform === 'win32' ? 'claude.cmd' : 'claude');
  let bin = 'claude';
  if (existsSync(managed)) {
    try {
      accessSync(managed, constants.X_OK);
      bin = managed;
    } catch {}
  }
  const r = spawnSync(bin, ['stop', sessionId], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status === 0) host.onEvent('agent', `${host.role}: Claude session ${sessionId.slice(0, 8)} was still running in the background; stopped it to resume here`);
}

const post = (url: string, out = false) =>
  `curl -s ${out ? '' : '-m 5 '}-X POST -H 'Content-Type: application/json' --data-binary @- '${url}'${out ? '' : ' >/dev/null'} 2>/dev/null; exit 0`;

/**
 * Hooks that report Claude's lifecycle back to SelfDrive.
 * lifecycle=true adds the TUI turn hooks (terminal transport); chat transport reads turns from stream-json instead.
 */
export function claudeHookSettings(hookUrl: string, opts: { lifecycle: boolean }) {
  const hook = (event: string, matcher?: string, out = false, timeout = 10) => [
    { ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command: post(`${hookUrl}/${event}`, out), timeout }] },
  ];
  const hooks: Record<string, unknown> = {
    // Waits for a decision from the UI (or answers at once in full-auto). One day is the ceiling.
    PermissionRequest: hook('PermissionRequest', '*', true, 86400),
    // Answers with the destructive-command guard's verdict (server/guard.ts), so it waits for the reply.
    PreToolUse: hook('PreToolUse', '*', true, 15),
    PostToolUse: hook('PostToolUse', '*'),
    SubagentStart: hook('SubagentStart'),
    SubagentStop: hook('SubagentStop'),
    PreCompact: hook('PreCompact'),
  };
  if (opts.lifecycle)
    Object.assign(hooks, {
      SessionStart: hook('SessionStart'),
      UserPromptSubmit: hook('UserPromptSubmit'),
      Stop: hook('Stop'),
      StopFailure: hook('StopFailure'),
      Notification: hook('Notification'),
    });
  return {
    hooks,
    ...(opts.lifecycle
      ? { statusLine: { type: 'command', command: `node '${join(HOOK_DIR, 'statusline.mjs')}' '${hookUrl}/StatusLine'`, padding: 0 } }
      : {}),
  };
}

const short = (v: unknown, n = 1500) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v, null, 1);
  return s.length > n ? s.slice(0, n) + ' …' : s;
};

/** A Claude tool call as an evidence entry: command/file, output tail, success when we can tell. */
function claudeToolEntry(p: any) {
  const name: string = p?.tool_name ?? 'tool';
  const input = p?.tool_input ?? {};
  const r = p?.tool_response;
  let output = '';
  let ok: boolean | null = null;
  if (r && typeof r === 'object') {
    output = [r.stdout, r.stderr].filter(Boolean).join('\n') || (typeof r.content === 'string' ? r.content : '');
    if (r.interrupted) ok = false;
    if (typeof r.exitCode === 'number') ok = r.exitCode === 0;
    else if (typeof r.returnCode === 'number') ok = r.returnCode === 0;
    else if (/^(Error|error:)|command not found|(?:exit(?:ed)?(?: with)? code|exit status)[:\s]+[1-9]/im.test(output)) ok = false;
  } else if (typeof r === 'string') output = r;
  const files = [input.file_path, input.notebook_path].filter((x): x is string => typeof x === 'string');
  return { name: name === 'Bash' ? 'bash' : name, detail: toolDetail(name, input), output: output.slice(-3000), ok, files };
}

/** A one-line summary of a tool call's input: the command, the file, the pattern… */
function toolDetail(name: string | undefined, input: any): string {
  if (!input || typeof input !== 'object') return '';
  const v = input.command ?? input.file_path ?? input.path ?? input.pattern ?? input.url ?? input.description ?? input.prompt ?? '';
  return String(v).replace(/\s+/g, ' ').slice(0, 200);
}

/**
 * Hook events both Claude transports share: permission requests and subagents.
 * Returns a value to send back to the hook, or undefined when the event is not one of these.
 */
export function handleClaudeSharedHook(agent: AgentRuntime, host: AgentHost, event: string, p: any, opts: { canDefer: boolean }): unknown {
  switch (event) {
    case 'PermissionRequest':
      // Switched to bypass in the UI while this process still runs with the old mode: honour it right away.
      if (host.livePermission === 'bypassPermissions')
        return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } };
      return (async () => {
        const options: ApprovalOption[] = [
          { id: 'allow', label: t('İzin ver'), kind: 'allow' },
          { id: 'deny', label: t('Reddet'), kind: 'deny' },
        ];
        if (opts.canDefer) options.push({ id: 'defer', label: t('Terminalde cevaplayacağım'), kind: 'defer' });
        const choice = await agent.addApproval({
          id: `${host.role}-perm-${p?.tool_use_id ?? Date.now()}`,
          role: host.role,
          title: t('{tool} kullanmak istiyor', { tool: p?.tool_name ?? 'Tool' }),
          detail: short(p?.tool_input ?? {}),
          options,
          autoOption: 'allow',
          source: 'permission',
          readOnlySafe: /^(Read|Glob|Grep|LS|WebSearch|WebFetch|TodoWrite)$|^mcp__selfdrive__/.test(String(p?.tool_name ?? '')),
        });
        if (choice === 'defer') return {};
        return {
          hookSpecificOutput: {
            hookEventName: 'PermissionRequest',
            decision: choice === 'allow' ? { behavior: 'allow' } : { behavior: 'deny', message: 'The user denied this in SelfDrive.' },
          },
        };
      })();
    case 'PreToolUse':
      if (!p?.agent_id) agent.setTool({ name: p?.tool_name ?? 'tool', detail: toolDetail(p?.tool_name, p?.tool_input), since: Date.now() });
      if (!p?.agent_id && (p?.tool_name === 'Agent' || p?.tool_name === 'Task')) {
        const input = p.tool_input ?? {};
        host.onSubagent({
          kind: 'spawn',
          toolUseId: p.tool_use_id ?? '',
          agentType: input.subagent_type ?? 'general-purpose',
          description: input.description ?? '',
          prompt: input.prompt ?? '',
        });
      }
      return null;
    case 'PostToolUse':
      if (!p?.agent_id) {
        if (agent.tool) agent.setTool(null);
        host.onToolDone(claudeToolEntry(p));
      }
      if (p?.agent_id) host.onSubagent({ kind: 'tool', agentId: p.agent_id, tool: p.tool_name ?? 'tool' });
      return null;
    case 'SubagentStart':
      if (p?.agent_id) host.onSubagent({ kind: 'start', agentId: p.agent_id, agentType: p.agent_type ?? 'subagent' });
      return null;
    case 'SubagentStop':
      if (p?.agent_id)
        host.onSubagent({
          kind: 'stop',
          agentId: p.agent_id,
          lastMessage: typeof p.last_assistant_message === 'string' ? p.last_assistant_message : null,
          transcriptPath: p.agent_transcript_path ?? null,
        });
      return null;
    case 'PreCompact':
      host.onCompact('start');
      return null;
  }
  return undefined;
}
