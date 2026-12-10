import { classifyCodex } from '../fallback.ts';
import { codexGuardArgs, guardEnv } from '../codexGuard.ts';
import { parseResetText, updateCodex } from '../usage.ts';
import type { AgentConfig } from '../types.ts';
import { JsonRpcProcess, type RpcRequest } from '../jsonrpc.ts';
import { AgentRuntime, chatItem, type AgentHost } from './base.ts';
import { codexPermission } from '../adapters/codexShared.ts';
import { SKILL_PATH } from '../config.ts';
import { projectTmpEnv } from '../tmpfiles.ts';
import { t } from '../i18n.ts';
import { browserMcp } from '../browserMcp.ts';

const THINKING = () => t('model yanıt hazırlıyor');
const COMPACTING = () => t('konuşma sıkıştırılıyor');

/** Codex through `codex app-server` (JSON-RPC, thread/turn model). Used for chat views. */
/** Codex reports a hit quota as codexErrorInfo "usageLimitExceeded" (string or tagged object). */
function isUsageLimit(err: any): boolean {
  const info = err?.codexErrorInfo;
  return info === 'usageLimitExceeded' || (info && typeof info === 'object' && 'usageLimitExceeded' in info) || /usage limit/i.test(err?.message ?? '');
}

export class CodexAppServerAgent extends AgentRuntime {
  readonly transport = 'codex-app-server';
  readonly canSteer = true;
  /** Set when the current turn failed on a usage limit; reported after the turn-end bookkeeping. */
  private failure: import('../fallback.ts').Failure | null = null;
  private rpc: JsonRpcProcess | null = null;
  private threadId: string | null = null;
  private turnId: string | null = null;
  private lastAgentText: string | null = null;
  private stopping = false;
  /** A new thread gets the SelfDrive skill attached to its first turn. */
  private needsSkill = false;
  private spawnPrompts: string[] = [];

  constructor(
    host: AgentHost,
    config: AgentConfig,
    private bin: string,
  ) {
    super(host, config);
  }

  async start() {
    if (this.rpc) return;
    this.stopping = false;
    this.setState('starting', null);
    const rpc = new JsonRpcProcess(this.bin, ['app-server', ...codexGuardArgs()], { cwd: this.host.project.path, env: { ...projectTmpEnv(this.host.project.id), ...guardEnv(this.host.hookUrl) }, strict: false });
    this.rpc = rpc;
    rpc.on('notification', (m: string, p: any) => this.onNotification(m, p));
    rpc.on('request', (r: RpcRequest) => void this.onRequest(r));
    rpc.on('stderr', (t: string) => {
      if (/error/i.test(t)) this.host.onEvent('stderr', `${this.host.role}: ${t.trim().slice(0, 400)}`);
    });
    rpc.on('exit', (code: number) => {
      this.denyApprovals();
      this.rpc = null;
      this.turnId = null;
      this.setState(this.stopping ? 'stopped' : 'error', this.stopping ? null : `app-server exited (${code})`);
    });

    try {
      await rpc.request('initialize', { clientInfo: { name: 'selfdrive', title: 'SelfDrive', version: '0.1.0' }, capabilities: null }, 20000);
      rpc.notify('initialized');
      const perm = codexPermission(this.config.permission);
      const common = {
        model: this.config.model || null,
        cwd: this.host.project.path,
        approvalPolicy: perm.approval,
        sandbox: perm.sandbox,
        developerInstructions: this.host.systemPrompt,
        // Codex reads only AGENTS.md by default; let projects that keep their rules in CLAUDE.md be read too.
        config: {
          mcp_servers: { selfdrive: { url: this.host.mcpUrl }, ...((b) => (b ? { playwright: b } : {}))(browserMcp()) },
          project_doc_fallback_filenames: ['CLAUDE.md'],
        },
      };
      const prev = this.host.session;
      const picked = prev?.resumable && this.host.takePickedSession() === prev.sessionId;
      let res: any;
      if (prev?.resumable) {
        try {
          res = await rpc.request('thread/resume', { threadId: prev.sessionId, ...common }, 30000);
        } catch (err: any) {
          this.host.onEvent('agent', `${this.host.role}: could not resume thread (${err.message})${picked ? '' : ', starting a new one'}`);
          // the user asked for THIS conversation: say why it did not open instead of quietly starting another one
          if (picked) {
            const busy = /active writer|already has an active/i.test(err.message);
            const msg = busy
              ? t('Bu konuşma şu an başka bir uygulamada (ör. Codex uygulaması) açık. Orada kapatıp oturumu yeniden seç.')
              : t('Seçilen konuşma açılamadı: {error}', { error: err.message });
            this.host.onChat(chatItem(this.host.role, 'error', msg));
            this.host.saveSession(prev.sessionId, true);
            this.setState('error', msg);
            rpc.kill();
            return;
          }
        }
      }
      let fresh = false;
      if (!res) {
        res = await rpc.request('thread/start', common, 30000);
        this.needsSkill = true;
        fresh = true;
      }
      this.threadId = res.thread.id;
      // A new thread is written to disk only with its first turn; until then there is nothing to resume.
      this.host.saveSession(this.threadId!, !fresh);
      if (picked && !fresh) await this.importHistory(rpc, res.itemsBackwardsCursor ?? null);
      this.setState('idle', null);
    } catch (err: any) {
      this.setState('error', err.message);
      rpc.kill();
    }
  }

  /** A conversation picked from the list: its last messages, so the chat shows where it left off. */
  private async importHistory(rpc: JsonRpcProcess, cursor: string | null) {
    try {
      const page = await rpc.request('thread/items/list', { threadId: this.threadId, cursor, sortDirection: 'desc', limit: 120 }, 30000);
      const role = this.host.role;
      const items = ((page?.data ?? []) as any[])
        .slice()
        .reverse()
        .flatMap((e) => {
          const it = e.item ?? {};
          const ts = e.completedAtMs ?? e.startedAtMs ?? Date.now();
          if (it.type === 'userMessage') {
            const text = (it.content ?? []).map((c: any) => (c.type === 'text' ? c.text : '')).join('\n').trim();
            return text ? [chatItem(role, 'user', text, { id: `hist-${it.id}`, ts })] : [];
          }
          if (it.type === 'agentMessage' && it.text?.trim()) return [chatItem(role, 'agent', it.text, { id: `hist-${it.id}`, ts })];
          return [];
        })
        .slice(-40);
      if (!items.length) return;
      this.host.onChat(chatItem(role, 'system', t('Seçilen konuşmanın son {n} mesajı (önceki geçmiş Codex\'te duruyor)', { n: items.length }), { ts: items[0].ts - 1 }));
      for (const c of items) this.host.onChat(c);
    } catch (err: any) {
      this.host.onEvent('agent', `${this.host.role}: could not load the conversation's history (${err.message})`);
    }
  }

  async stop() {
    this.stopping = true;
    this.denyApprovals();
    this.rpc?.kill();
    if (!this.rpc) this.setState('stopped', null);
  }

  async send(text: string) {
    if (!this.rpc || !this.threadId) throw new Error('agent not running');
    const input: any[] = [{ type: 'text', text, text_elements: [] }];
    // The SelfDrive skill belongs to the thread's first turn, so it is spent only once a turn really took it:
    // a rejected turn/start must leave it pending for the retry (only thread/start ever re-arms it).
    const withSkill = this.needsSkill;
    if (withSkill) input.unshift({ type: 'skill', name: 'selfdrive', path: SKILL_PATH });
    if (this.turnId && this.state !== 'idle') {
      await this.rpc.request('turn/steer', { threadId: this.threadId, input, expectedTurnId: this.turnId });
      if (withSkill) this.needsSkill = false;
      return;
    }
    // Nothing about the turn is committed until turn/start resolves: if it rejects (usage limit, overload,
    // unknown model) the agent must not be left 'working' with no turn running — isActive, busyRoles and the
    // watchdog all read that state. 'turn/started' sets 'working' too, so nothing is lost either way.
    const res = await this.rpc.request('turn/start', {
      threadId: this.threadId,
      input,
      effort: this.config.effort || null,
    });
    if (this.state !== 'working') this.setState('working', null);
    this.host.onTurnStart('selfdrive');
    this.turnId = res?.turn?.id ?? this.turnId;
    if (withSkill) this.needsSkill = false;
  }

  pid() {
    return this.rpc?.child.pid ?? null;
  }

  async readThread(threadId: string) {
    if (!this.rpc) return null;
    const res = await this.rpc.request('thread/read', { threadId, includeTurns: true }, 20000).catch(() => null);
    return res?.thread ?? null;
  }

  async interrupt() {
    if (this.rpc && this.threadId && this.turnId)
      await this.rpc.request('turn/interrupt', { threadId: this.threadId, turnId: this.turnId }).catch(() => {});
  }

  async compact() {
    if (this.rpc && this.threadId) {
      this.host.onCompact('start');
      await this.rpc.request('thread/compact/start', { threadId: this.threadId }).catch((e) => this.host.onEvent('error', e.message));
    }
  }

  private compacting = false;
  private waiting = false;

  /** Between steps of a turn nothing streams while the model works; say so, with the time it started. */
  private thinking() {
    this.waiting = true;
    this.setTool({ name: THINKING(), detail: '', since: Date.now() });
  }
  private stopThinking() {
    if (!this.waiting) return;
    this.waiting = false;
    if (this.tool?.name === THINKING()) this.setTool(null);
  }

  private onNotification(method: string, p: any) {
    switch (method) {
      case 'turn/started':
        this.turnId = p.turn?.id ?? this.turnId;
        this.lastAgentText = null;
        if (this.state !== 'working') this.setState('working', null);
        this.thinking();
        break;
      case 'turn/completed': {
        this.turnId = null;
        this.compacting = false;
        this.waiting = false;
        if (this.tool) this.setTool(null);
        if (this.threadId) this.host.saveSession(this.threadId, true);
        const status = p.turn?.status;
        if (status === 'failed') {
          this.host.onChat(chatItem(this.host.role, 'error', p.turn?.error?.message ?? 'turn failed'));
          // An earlier error notification may carry the real Codex code. A completion with generic text must not erase it.
          const info = p.turn?.error?.codexErrorInfo;
          if (info !== undefined || !this.failure || this.failure.kind === 'task')
            this.failure = classifyCodex(info, p.turn?.error?.message ?? '');
        } else {
          // A nonfatal notification during a successful turn must not be reported as the turn's failure.
          this.failure = null;
        }
        this.setState('idle', null);
        if (this.failure) {
          this.host.onFailure(this.failure);
          this.failure = null;
        }
        this.host.onTurnEnd({ lastMessage: this.lastAgentText, reason: `turn ${status}` });
        break;
      }
      case 'account/rateLimits/updated':
        updateCodex(p?.rateLimits);
        break;
      case 'item/started':
        this.onItem(p.item, false);
        break;
      case 'item/completed':
        this.onItem(p.item, true);
        // the turn goes on: the model is preparing its next step (shown with a running clock)
        if (this.turnId && !this.compacting && !this.tool) this.thinking();
        break;
      case 'item/agentMessage/delta':
        this.stopThinking();
        this.host.onChatDelta(p.itemId, p.delta);
        break;
      case 'thread/tokenUsage/updated': {
        const u = p.tokenUsage;
        if (u) this.setContext(u.last?.inputTokens ?? u.total?.inputTokens ?? 0, u.modelContextWindow ?? null);
        break;
      }
      case 'thread/compacted':
        if (this.compacting) break; // the contextCompaction item already reported it
        this.host.onCompact('done');
        break;
      case 'error':
        this.host.onChat(chatItem(this.host.role, 'error', p?.error?.message ?? JSON.stringify(p)));
        if (p?.error) {
          const f = classifyCodex(p.error.codexErrorInfo, p.error.message ?? '');
          // Only an error during a turn is held for its completion. An idle error has no turn to report it.
          if (this.turnId) this.failure = f;
          else this.host.onFailure(f);
        }
        break;
    }
  }

  private onItem(item: any, done: boolean) {
    const role = this.host.role;
    const status = done ? 'done' : 'running';
    switch (item.type) {
      case 'agentMessage':
        if (!done) this.stopThinking();
        break;
    }
    switch (item.type) {
      case 'agentMessage':
        if (done) this.lastAgentText = item.text;
        this.host.onChat(chatItem(role, 'agent', item.text ?? '', { id: item.id, status }));
        break;
      case 'reasoning': {
        const text = [...(item.summary ?? [])].join('\n').trim();
        if (done && text) this.host.onChat(chatItem(role, 'reasoning', text, { id: item.id }));
        break;
      }
      case 'commandExecution':
        this.setTool(done ? null : { name: 'shell', detail: String(item.command ?? '').slice(0, 200), since: Date.now() });
        if (done)
          this.host.onToolDone({
            name: 'shell',
            detail: String(item.command ?? ''),
            output: String(item.aggregatedOutput ?? '').slice(-3000),
            ok: typeof item.exitCode === 'number' ? item.exitCode === 0 : item.status === 'failed' ? false : null,
            files: [],
          });
        this.host.onChat(
          chatItem(role, 'command', done ? (item.aggregatedOutput ?? '').slice(-4000) : '', {
            id: item.id,
            title: item.command,
            status: done ? (item.status === 'completed' && item.exitCode == null ? 'ok' : item.exitCode === 0 ? 'ok' : item.exitCode != null ? `exit ${item.exitCode}` : item.status === 'failed' ? 'error' : 'ok') : 'running',
          }),
        );
        break;
      case 'fileChange':
        if (done) this.host.onToolDone({ name: 'edit', detail: 'file changes', output: '', ok: true, files: (item.changes ?? []).map((c: any) => c.path) });
        this.host.onChat(
          chatItem(role, 'file', (item.changes ?? []).map((c: any) => `${c.kind?.type ?? c.kind ?? 'edit'} ${c.path}`).join('\n'), {
            id: item.id,
            title: 'File changes',
            status,
          }),
        );
        break;
      case 'mcpToolCall': {
        this.setTool(done ? null : { name: `${item.server}.${item.tool}`, detail: '', since: Date.now() });
        const failed = !!item.error || item.status === 'failed';
        if (done)
          this.host.onToolDone({
            name: `${item.server}.${item.tool}`,
            detail: JSON.stringify(item.arguments ?? {}, null, 1),
            output: mcpResultText(item).slice(0, 3000),
            ok: !failed,
            files: [],
          });
        this.host.onChat(
          chatItem(role, 'tool', done ? mcpResultText(item).slice(0, 3000) : JSON.stringify(item.arguments ?? {}, null, 1), {
            id: item.id,
            title: `${item.server}.${item.tool}`,
            status: done ? (failed ? 'error' : 'ok') : 'running',
          }),
        );
        break;
      }
      case 'webSearch':
        if (done) this.host.onChat(chatItem(role, 'tool', item.query ?? '', { id: item.id, title: 'web search', status: 'ok' }));
        break;
      case 'collabAgentToolCall':
        if (item.tool === 'spawnAgent' && !done && item.prompt) this.spawnPrompts.push(item.prompt);
        break;
      case 'subAgentActivity':
        if (!done) break;
        if (item.kind === 'started')
          this.host.onSubagent({ kind: 'start', agentId: item.agentThreadId, agentType: item.agentPath || 'subagent', threadId: item.agentThreadId, prompt: this.spawnPrompts.shift() });
        else if (item.kind === 'completed' || item.kind === 'interrupted')
          this.host.onSubagent({ kind: 'stop', agentId: item.agentThreadId, lastMessage: null, failed: item.kind === 'interrupted' });
        break;
      case 'contextCompaction':
        if (!done) {
          this.compacting = true;
          this.setTool({ name: COMPACTING(), detail: '', since: Date.now() });
          this.host.onCompact('start');
          break;
        }
        this.host.onChat(chatItem(role, 'system', 'Context compacted', { id: item.id }));
        if (this.compacting) this.host.onCompact('done');
        this.compacting = false;
        this.setTool(null);
        break;
    }
  }

  private async onRequest(r: RpcRequest) {
    const rpc = this.rpc!;
    const p = r.params ?? {};
    const role = this.host.role;
    const id = `${role}-${r.id}`;
    switch (r.method) {
      case 'item/commandExecution/requestApproval':
      case 'execCommandApproval': {
        const choice = await this.addApproval({
          id,
          role,
          source: 'permission',
          autoOption: 'acceptForSession',
          title: t('Komut çalıştırılsın mı?'),
          detail: [p.command ?? (Array.isArray(p.command) ? p.command.join(' ') : ''), p.cwd, p.reason].filter(Boolean).join('\n'),
          options: [
            { id: 'accept', label: 'Allow', kind: 'allow' },
            { id: 'acceptForSession', label: 'Allow for session', kind: 'allow' },
            { id: 'decline', label: 'Deny', kind: 'deny' },
          ],
        });
        rpc.respond(r.id, r.method === 'execCommandApproval' ? { decision: legacy(choice) } : { decision: choice });
        break;
      }
      case 'item/fileChange/requestApproval':
      case 'applyPatchApproval': {
        const choice = await this.addApproval({
          id,
          role,
          source: 'permission',
          autoOption: 'acceptForSession',
          title: t('Dosya değişiklikleri uygulansın mı?'),
          detail: [p.reason, p.grantRoot].filter(Boolean).join('\n') || 'The agent wants to edit files.',
          options: [
            { id: 'accept', label: 'Allow', kind: 'allow' },
            { id: 'acceptForSession', label: 'Allow for session', kind: 'allow' },
            { id: 'decline', label: 'Deny', kind: 'deny' },
          ],
        });
        rpc.respond(r.id, r.method === 'applyPatchApproval' ? { decision: legacy(choice) } : { decision: choice });
        break;
      }
      case 'item/permissions/requestApproval': {
        const choice = await this.addApproval({
          id,
          role,
          source: 'permission',
          autoOption: 'session',
          title: 'Ek yetki verilsin mi?',
          detail: `${p.reason ?? ''}\n${JSON.stringify(p.permissions ?? {}, null, 1)}`.trim(),
          options: [
            { id: 'turn', label: 'Allow this turn', kind: 'allow' },
            { id: 'session', label: 'Allow for session', kind: 'allow' },
            { id: 'deny', label: 'Deny', kind: 'deny' },
          ],
        });
        rpc.respond(r.id, choice === 'deny' ? { permissions: {}, scope: 'turn' } : { permissions: p.permissions ?? {}, scope: choice });
        break;
      }
      case 'mcpServer/elicitation/request': {
        // Our own MCP server never elicits, but Codex can ask before calling a tool.
        if (p.serverName === 'selfdrive') {
          rpc.respond(r.id, { action: 'accept', content: {}, _meta: null });
          break;
        }
        const choice = await this.addApproval({
          id,
          role,
          source: 'question',
          autoOption: 'accept',
          title: `${p.serverName} soruyor`,
          detail: p.message ?? '',
          options: [
            { id: 'accept', label: 'Accept', kind: 'allow' },
            { id: 'decline', label: 'Decline', kind: 'deny' },
          ],
        });
        rpc.respond(r.id, { action: choice, content: choice === 'accept' ? {} : null, _meta: null });
        break;
      }
      case 'item/tool/requestUserInput': {
        // Questions are routed into the chat as text; we answer with the first option so the turn can finish.
        const answers: Record<string, unknown> = {};
        for (const q of p.questions ?? []) {
          this.host.onChat(chatItem(role, 'system', `Question from agent: ${q.question}`));
          answers[q.id] = { answers: q.options?.[0]?.label ? [q.options[0].label] : [] };
        }
        rpc.respond(r.id, { answers });
        break;
      }
      default:
        rpc.respondError(r.id, `selfdrive does not handle ${r.method}`);
    }
  }
}

function legacy(choice: string) {
  return choice === 'accept' ? 'approved' : choice === 'acceptForSession' ? 'approved_for_session' : 'denied';
}

function mcpResultText(item: any): string {
  if (item.error) return typeof item.error === 'string' ? item.error : (item.error.message ?? JSON.stringify(item.error));
  const content = item.result?.content;
  if (Array.isArray(content)) return content.map((c: any) => c.text ?? `[${c.type}]`).join('\n');
  return JSON.stringify(item.result ?? '', null, 1);
}
