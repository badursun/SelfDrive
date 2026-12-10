import { classifyText } from '../fallback.ts';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import type { AgentConfig } from '../types.ts';
import { JsonRpcProcess, type RpcRequest } from '../jsonrpc.ts';
import { AgentRuntime, chatItem, itemId, type AgentHost } from './base.ts';
import { readSkill } from '../config.ts';
import { projectTmpEnv } from '../tmpfiles.ts';

/**
 * Any agent that speaks the Agent Client Protocol (opencode acp, gemini --experimental-acp,
 * claude-code-acp, codex-acp, ...). This is the generic path for agents added later.
 */
export class AcpAgent extends AgentRuntime {
  readonly transport = 'acp';
  readonly canSteer = false;
  private rpc: JsonRpcProcess | null = null;
  private sessionId: string | null = null;
  private stopping = false;
  private msgItem: { id: string; text: string } | null = null;
  private thoughtItem: { id: string; text: string } | null = null;
  private lastText: string | null = null;
  private sysPromptSent = false;

  constructor(
    host: AgentHost,
    config: AgentConfig,
    private cmd: string,
    private args: string[],
  ) {
    super(host, config);
  }

  async start() {
    if (this.rpc) return;
    this.stopping = false;
    this.setState('starting', null);
    const rpc = new JsonRpcProcess(this.cmd, this.args, { cwd: this.host.project.path, env: projectTmpEnv(this.host.project.id), strict: true });
    this.rpc = rpc;
    rpc.on('notification', (m: string, p: any) => m === 'session/update' && this.onUpdate(p?.update));
    rpc.on('request', (r: RpcRequest) => void this.onRequest(r));
    rpc.on('exit', (code: number) => {
      this.denyApprovals();
      this.rpc = null;
      this.setState(this.stopping ? 'stopped' : 'error', this.stopping ? null : `acp agent exited (${code})`);
    });
    try {
      const init = await rpc.request(
        'initialize',
        {
          protocolVersion: 1,
          clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false },
          clientInfo: { name: 'selfdrive', version: '0.1.0' },
        },
        30000,
      );
      const caps = init?.agentCapabilities ?? {};
      const mcpServers = caps.mcpCapabilities?.http
        ? [{ type: 'http', name: 'selfdrive', url: this.host.mcpUrl, headers: [] }]
        : [];
      if (!mcpServers.length)
        this.host.onEvent('agent', `${this.host.role}: agent has no HTTP MCP support; SelfDrive tools are unavailable to it`);

      const prev = this.host.session;
      let res: any = null;
      if (prev?.resumable && caps.loadSession) {
        try {
          res = await rpc.request('session/load', { sessionId: prev.sessionId, cwd: this.host.project.path, mcpServers }, 60000);
          this.sessionId = prev.sessionId;
          this.sysPromptSent = true;
        } catch {
          res = null;
        }
      }
      if (!this.sessionId) {
        res = await rpc.request('session/new', { cwd: this.host.project.path, mcpServers }, 60000);
        this.sessionId = res.sessionId;
      }
      this.host.saveSession(this.sessionId!, !!caps.loadSession);

      if (this.config.model && res?.models?.availableModels?.some((m: any) => m.modelId === this.config.model))
        await rpc.request('session/set_model', { sessionId: this.sessionId, modelId: this.config.model }).catch(() => {});
      if (this.config.permission && res?.modes?.availableModes?.some((m: any) => m.id === this.config.permission))
        await rpc.request('session/set_mode', { sessionId: this.sessionId, modeId: this.config.permission }).catch(() => {});
      this.setState('idle', null);
    } catch (err: any) {
      this.setState('error', err.message);
      rpc.kill();
    }
  }

  async stop() {
    this.stopping = true;
    this.denyApprovals();
    this.rpc?.kill();
    if (!this.rpc) this.setState('stopped', null);
  }

  async send(text: string) {
    if (!this.rpc || !this.sessionId) throw new Error('agent not running');
    // ACP has no system prompt field; the role brief goes in front of the first message.
    const body = this.sysPromptSent ? text : `${this.host.systemPrompt}\n\n---\n\n# SelfDrive skill\n\n${readSkill()}\n\n---\n\n${text}`;
    this.lastText = null;
    this.msgItem = null;
    this.thoughtItem = null;
    this.setState('working', null);
    this.host.onTurnStart('selfdrive');
    this.rpc
      .request('session/prompt', { sessionId: this.sessionId, prompt: [{ type: 'text', text: body }] })
      .then((r) => {
        this.sysPromptSent = true;
        this.setState('idle', null);
        this.host.onTurnEnd({ lastMessage: this.lastText, reason: `stop ${r?.stopReason ?? 'end_turn'}` });
      })
      .catch((err) => {
        this.host.onChat(chatItem(this.host.role, 'error', err.message));
        this.setState('idle', null);
        const detail = typeof err?.data === 'string' ? err.data : err?.data ? JSON.stringify(err.data) : '';
        this.host.onFailure(classifyText(`${err?.message ?? ''}\n${detail}`, String(err?.code ?? 'acp')));
        this.host.onTurnEnd({ lastMessage: this.lastText, reason: 'error' });
      });
  }

  pid() {
    return this.rpc?.child.pid ?? null;
  }

  async interrupt() {
    if (this.rpc && this.sessionId) this.rpc.notify('session/cancel', { sessionId: this.sessionId });
  }

  async compact() {
    await this.send('/compact');
  }

  private onUpdate(u: any) {
    if (!u) return;
    const role = this.host.role;
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': {
        const t = u.content?.type === 'text' ? u.content.text : '';
        if (!this.msgItem) {
          this.msgItem = { id: itemId('agent'), text: '' };
          this.thoughtItem = null;
        }
        this.msgItem.text += t;
        this.lastText = this.msgItem.text;
        this.host.onChat(chatItem(role, 'agent', this.msgItem.text, { id: this.msgItem.id }));
        break;
      }
      case 'agent_thought_chunk': {
        const t = u.content?.type === 'text' ? u.content.text : '';
        if (!this.thoughtItem) this.thoughtItem = { id: itemId('reasoning'), text: '' };
        this.thoughtItem.text += t;
        this.host.onChat(chatItem(role, 'reasoning', this.thoughtItem.text, { id: this.thoughtItem.id }));
        break;
      }
      case 'tool_call':
      case 'tool_call_update': {
        this.msgItem = null;
        const out = (u.content ?? [])
          .map((c: any) => (c.type === 'content' ? (c.content?.text ?? '') : c.type === 'diff' ? `diff ${c.path}` : ''))
          .join('\n');
        this.host.onChat(
          chatItem(role, u.kind === 'execute' ? 'command' : u.kind === 'edit' ? 'file' : 'tool', out.slice(-3000), {
            id: `tool-${u.toolCallId}`,
            title: u.title ?? u.kind ?? 'tool',
            status: u.status === 'completed' ? 'ok' : u.status === 'failed' ? 'error' : 'running',
          }),
        );
        break;
      }
      case 'plan':
        this.host.onChat(
          chatItem(role, 'system', (u.entries ?? []).map((e: any) => `${e.status === 'completed' ? '✓' : '•'} ${e.content}`).join('\n'), {
            id: `plan-${this.sessionId}`,
            title: 'Plan',
          }),
        );
        break;
    }
  }

  private async onRequest(r: RpcRequest) {
    const rpc = this.rpc!;
    const p = r.params ?? {};
    try {
      switch (r.method) {
        case 'session/request_permission': {
          const opts = (p.options ?? []) as { optionId: string; name: string; kind: string }[];
          const choice = await this.addApproval({
            id: `${this.host.role}-${r.id}`,
            role: this.host.role,
            title: p.toolCall?.title ?? 'Permission requested',
            detail: JSON.stringify(p.toolCall?.rawInput ?? p.toolCall ?? {}, null, 1).slice(0, 2000),
            options: opts.map((o) => ({ id: o.optionId, label: o.name, kind: o.kind.startsWith('allow') ? 'allow' : 'deny' })),
            autoOption: (opts.find((o) => o.kind === 'allow_always') ?? opts.find((o) => o.kind.startsWith('allow')))?.optionId,
            source: 'permission',
            readOnlySafe: ['read', 'search', 'think', 'fetch'].includes(p.toolCall?.kind) || /selfdrive/i.test(String(p.toolCall?.title ?? '')),
          });
          rpc.respond(r.id, { outcome: { outcome: 'selected', optionId: choice } });
          break;
        }
        case 'fs/read_text_file': {
          const text = readFileSync(this.safePath(p.path), 'utf8');
          const lines = text.split('\n');
          const start = Math.max(0, (p.line ?? 1) - 1);
          rpc.respond(r.id, { content: lines.slice(start, p.limit ? start + p.limit : undefined).join('\n') });
          break;
        }
        case 'fs/write_text_file': {
          const file = this.safePath(p.path);
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, p.content);
          rpc.respond(r.id, null);
          break;
        }
        default:
          rpc.respondError(r.id, `selfdrive does not handle ${r.method}`);
      }
    } catch (err: any) {
      rpc.respondError(r.id, err.message, -32000);
    }
  }

  /** The agent may only touch files inside the project folder through us. */
  private safePath(p: string) {
    const root = resolve(this.host.project.path);
    const full = resolve(root, isAbsolute(p) ? p : p);
    if (full !== root && !full.startsWith(root + '/')) throw new Error(`path outside project: ${p}`);
    // and after symlinks: the nearest existing part of the path must still be in the project
    const realRoot = realpathSync(root);
    let probe = full;
    while (!existsSync(probe) && probe !== dirname(probe)) probe = dirname(probe);
    const real = realpathSync(probe);
    if (real !== realRoot && !real.startsWith(realRoot + '/')) throw new Error(`path outside project (link): ${p}`);
    if (lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink() && !existsSync(full)) throw new Error(`broken link: ${p}`);
    return full;
  }
}
