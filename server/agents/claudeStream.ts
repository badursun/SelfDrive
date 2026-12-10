import { classifyClaude } from '../fallback.ts';
import { parseResetText } from '../usage.ts';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { AgentConfig } from '../types.ts';
import { agentEnv } from '../env.ts';
import { projectTmpEnv } from '../tmpfiles.ts';
import { AgentRuntime, chatItem, type AgentHost } from './base.ts';
import { claudeCommonArgs, claudeHookSettings, claudeSessionArgs, handleClaudeSharedHook } from '../adapters/claudeShared.ts';
import { signalChild } from '../childSignal.ts';

/** Claude Code headless (`-p` with stream-json in and out), one long-lived process. Used for chat views. */
export class ClaudeStreamAgent extends AgentRuntime {
  readonly transport = 'claude-stream-json';
  /** Messages written while busy are queued by Claude and folded into the run. */
  readonly canSteer = true;
  private child: ChildProcessWithoutNullStreams | null = null;
  private buf = '';
  private stopping = false;
  private lastText: string | null = null;
  private toolItems = new Map<string, string>();

  constructor(
    host: AgentHost,
    config: AgentConfig,
    private bin: string,
  ) {
    super(host, config);
  }

  async start() {
    if (this.child) return;
    this.stopping = false;
    this.setState('starting', null);
    const sessionArgs = claudeSessionArgs(this.host, randomUUID());
    const args = [
      '-p',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      ...claudeCommonArgs(this.host, this.config),
      '--settings',
      JSON.stringify(claudeHookSettings(this.host.hookUrl, { lifecycle: false })),
      ...sessionArgs,
    ];
    const child = spawn(this.bin, args, { cwd: this.host.project.path, env: agentEnv(projectTmpEnv(this.host.project.id)), stdio: 'pipe' });
    this.child = child;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d: string) => this.onData(d));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d: string) => this.host.onEvent('stderr', `${this.host.role}: ${d.trim().slice(0, 400)}`));
    child.stdin.on('error', (err) => {
      if (this.stopping) return;
      const text = `Claude stdin error: ${err.message}`;
      this.host.onChat(chatItem(this.host.role, 'error', text));
      this.setState('error', text);
      this.host.onFailure(classifyClaude('unknown', text));
      this.host.onTurnEnd({ lastMessage: this.lastText, reason: 'stdin error' });
    });
    child.on('error', (err) => {
      if (this.stopping) return;
      const text = `Claude spawn error: ${err.message}`;
      this.host.onChat(chatItem(this.host.role, 'error', text));
      this.setState('error', text);
      this.host.onFailure(classifyClaude('unknown', text));
      this.host.onTurnEnd({ lastMessage: this.lastText, reason: 'spawn error' });
    });
    child.on('exit', (code) => {
      this.denyApprovals();
      this.child = null;
      if (this.stopping) {
        this.setState('stopped', null);
        return;
      }
      // A CLI that ends with nothing in flight has simply stopped; one that ends during a turn has failed it.
      // The stdin-error path already reports that failure; the exit path must too, or the turn never closes.
      if (this.state !== 'working' && this.state !== 'waiting' && this.state !== 'starting') {
        this.setState('stopped', null);
        return;
      }
      const text = `claude exited (${code})`;
      this.setState('error', text);
      this.host.onFailure(classifyClaude('unknown', text));
      this.host.onTurnEnd({ lastMessage: this.lastText, reason: 'process exited' });
    });
    // Headless Claude prints nothing until the first message; treat it as ready once spawned.
    this.setState('idle', null);
  }

  async stop() {
    this.stopping = true;
    this.denyApprovals();
    const c = this.child;
    if (!c) return this.setState('stopped', null);
    c.stdin.end();
    signalChild(c, 'SIGTERM');
    setTimeout(() => signalChild(c, 'SIGKILL'), 3000).unref();
  }

  async send(text: string) {
    if (!this.child) throw new Error('agent not running');
    this.child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } }) + '\n');
    if (this.state !== 'working') {
      this.lastText = null;
      this.setState('working', null);
      this.host.onTurnStart('selfdrive');
    }
  }

  handleHook(event: string, p: any): unknown {
    return handleClaudeSharedHook(this, this.host, event, p, { canDefer: false });
  }

  pid() {
    return this.child?.pid ?? null;
  }

  async interrupt() {
    this.child?.stdin.write(
      JSON.stringify({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'interrupt' } }) + '\n',
    );
  }

  async compact() {
    // Slash commands work in stream-json input too.
    await this.send('/compact');
  }

  private onData(chunk: string) {
    this.buf += chunk;
    let nl: number;
    while ((nl = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, nl).trim();
      this.buf = this.buf.slice(nl + 1);
      if (!line) continue;
      try {
        this.onMessage(JSON.parse(line));
      } catch {
        /* not JSON */
      }
    }
  }

  private onMessage(m: any) {
    const role = this.host.role;
    if (m.type === 'system') {
      if (m.subtype === 'init' && m.session_id) this.host.saveSession(m.session_id, true);
      if (m.subtype === 'compact_boundary') {
        this.host.onCompact('done');
        this.host.onChat(chatItem(role, 'system', 'Context compacted'));
      }
      return;
    }
    if (m.type === 'assistant') {
      const usage = m.message?.usage;
      if (usage) {
        const used = (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
        const window = /\[1m\]/.test(this.config.model ?? '') ? 1_000_000 : 200_000;
        this.setContext(used, window);
      }
      for (const c of m.message?.content ?? []) {
        if (c.type === 'text' && c.text?.trim()) {
          this.lastText = c.text;
          this.host.onChat(chatItem(role, 'agent', c.text));
        } else if (c.type === 'thinking' && c.thinking?.trim()) {
          this.host.onChat(chatItem(role, 'reasoning', c.thinking));
        } else if (c.type === 'tool_use') {
          const id = `tool-${c.id}`;
          this.toolItems.set(c.id, c.name);
          const isCmd = c.name === 'Bash';
          this.host.onChat(
            chatItem(role, isCmd ? 'command' : 'tool', isCmd ? '' : JSON.stringify(c.input ?? {}).slice(0, 1500), {
              id,
              title: isCmd ? c.input?.command : c.name,
              status: 'running',
            }),
          );
        }
      }
      return;
    }
    if (m.type === 'user') {
      for (const c of m.message?.content ?? []) {
        if (c.type !== 'tool_result') continue;
        const name = this.toolItems.get(c.tool_use_id);
        this.toolItems.delete(c.tool_use_id);
        const text = Array.isArray(c.content) ? c.content.map((x: any) => x.text ?? '').join('\n') : String(c.content ?? '');
        this.host.onChat(
          chatItem(role, name === 'Bash' ? 'command' : 'tool', text.slice(-3000), {
            id: `tool-${c.tool_use_id}`,
            title: name ?? 'tool',
            status: c.is_error ? 'error' : 'ok',
          }),
        );
      }
      return;
    }
    if (m.type === 'result') {
      if (m.is_error && m.result) this.host.onChat(chatItem(role, 'error', String(m.result)));
      this.setState('idle', null);
      if (m.is_error) this.host.onFailure(classifyClaude(String(m.subtype === 'success' ? '' : (m.error ?? '')), String(m.result ?? '')));
      this.host.onTurnEnd({ lastMessage: this.lastText ?? m.result ?? null, reason: `result ${m.subtype}` });
    }
  }
}
