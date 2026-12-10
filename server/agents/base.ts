import type {

  AgentConfig,
  AgentState,
  RunningTool,
  AgentStatus,
  Approval,
  ChatItem,
  ContextUsage,
  Project,
  Role,
} from '../types.ts';

/** Permission presets that mean "look, don't touch" (Codex read-only, Claude and opencode plan). */
const READ_ONLY = new Set(['read-only', 'plan']);

export interface TurnEnd {
  /** Final assistant text of the turn, when the transport can tell. */
  lastMessage: string | null;
  reason: string;
}

/** What a running agent may call back into. Implemented by the project orchestrator. */
export interface AgentHost {
  readonly project: Project;
  readonly role: Role;
  /** Streamable-HTTP MCP endpoint for this agent (token in the path). */
  readonly mcpUrl: string;
  /** Hook endpoint prefix for this agent: POST `${hookUrl}/<EventName>`. */
  readonly hookUrl: string;
  readonly systemPrompt: string;
  readonly session: { sessionId: string; resumable: boolean } | null;
  saveSession(sessionId: string, resumable: boolean): void;
  /** The session the user just picked in the session list (once), so the agent can bring its history over. */
  takePickedSession(): string | null;
  onStatus(): void;
  onChat(item: ChatItem): void;
  onChatDelta(itemId: string, delta: string): void;
  onPty(data: string, reset?: boolean): void;
  onTurnStart(source: 'selfdrive' | 'direct'): void;
  onTurnEnd(info: TurnEnd): void;
  onCompact(phase: 'start' | 'done'): void;
  onEvent(type: string, text: string): void;
  /** The AI refused work because a usage limit was hit; `resetsAt` (ms) when known. */
  onLimit(info: { provider: 'claude' | 'codex'; text: string; resetsAt: number | null }): void;
  /** A turn failed on the provider side (or the CLI's): classified in server/fallback.ts; the orchestrator retries or moves down the chain. */
  onFailure(f: import('../fallback.ts').Failure): void;
  /** Subagent lifecycle seen by the transport (Claude hooks, Codex items). */
  onSubagent(ev: SubagentEvent): void;
  /** Last size the browser's terminal reported, so a (re)started TUI draws at the right width. */
  readonly termSize: { cols: number; rows: number } | null;
  /** A tool call finished (for SelfDrive's own evidence trail). */
  onToolDone(t: { name: string; detail: string; output: string; ok: boolean | null; files: string[] }): void;
  /** Subagents this agent started that have not finished yet. */
  runningSubagents(): number;
  /** The turn has nothing left to wait for: the agent reported or asked, or new work is waiting for it. */
  turnSettled(): boolean;
  /** Full-auto: approvals resolve themselves with their autoOption. */
  readonly autoApprove: boolean;
  /** The permission preset currently chosen in the UI (may be newer than the one the process was launched with). */
  readonly livePermission: string;
  /** Settings changed while this agent was busy. */
  readonly pendingRestart: boolean;
}

export type SubagentEvent =
  | { kind: 'spawn'; toolUseId: string; agentType: string; description: string; prompt: string }
  | { kind: 'start'; agentId: string; agentType: string; threadId?: string; transcriptPath?: string; prompt?: string }
  | { kind: 'tool'; agentId: string; tool: string }
  | { kind: 'stop'; agentId: string; lastMessage: string | null; transcriptPath?: string | null; failed?: boolean };

export abstract class AgentRuntime {
  state: AgentState = 'stopped';
  /** Tool call in flight (set by hooks / item events). */
  tool: RunningTool | null = null;
  detail: string | null = null;
  context: ContextUsage | null = null;
  approvals = new Map<string, Approval & { resolve: (optionId: string) => void; reject: (error: unknown) => void }>();
  /** State before the first open approval, so overlapping requests restore the same state. */
  private approvalBase: AgentState | null = null;
  /** True when send() may be called while the agent is working (it steers the running turn). */
  abstract readonly canSteer: boolean;
  abstract readonly transport: string;

  constructor(
    protected host: AgentHost,
    readonly config: AgentConfig,
  ) {}

  abstract start(): Promise<void>;
  abstract stop(): Promise<void>;
  /** Deliver a message to the agent. Callers only call it while idle, unless canSteer. */
  abstract send(text: string): Promise<void>;
  abstract interrupt(): Promise<void>;
  abstract compact(): Promise<void>;

  /** Hook calls from the CLI (Claude hooks, Codex notify). A returned value is sent back to the hook as JSON. */
  handleHook(_event: string, _payload: any): unknown {
    return undefined;
  }

  /** A turn kept open only by background commands ends now (true if there was one). */
  endBackgroundWait(_why: string): boolean {
    return false;
  }

  /** OS process id of the agent itself, for the process view. */
  abstract pid(): number | null;

  setTool(tool: RunningTool | null) {
    this.tool = tool;
    this.host.onStatus();
  }

  /** Thread transcript of a Codex subagent; other transports return null. */
  async readThread(_threadId: string): Promise<any | null> {
    return null;
  }

  // Terminal-only surface; chat transports ignore these.
  write(_data: string): void {}
  resize(_cols: number, _rows: number): void {}
  buffer(): string {
    return '';
  }
  /** The terminal's size, for screens that draw it without resizing it. */
  screenSize(): { cols: number; rows: number } | null {
    return null;
  }

  protected setState(state: AgentState, detail: string | null = this.detail) {
    this.state = state;
    this.detail = detail;
    this.host.onStatus();
  }

  protected setContext(used: number, window: number | null) {
    this.context = { used, window, percent: window ? Math.min(100, Math.round((used / window) * 100)) : null };
    this.host.onStatus();
  }

  /** Full-auto choice for one approval; a read-only role is never lifted, whenever the switch happened. */
  private autoChoice(a: Approval): string {
    // Full-auto answers for you, but a role you set to read-only stays read-only: what it asks beyond that
    // (write, run outside its sandbox, more permissions) is refused, not granted. Its independence depends on it.
    if (a.source === 'permission' && READ_ONLY.has(this.host.livePermission) && !a.readOnlySafe) {
      const deny = a.options.find((o) => o.kind === 'deny');
      if (deny) {
        this.host.onEvent('approval', `${this.host.role}: refused "${a.title}" (read-only role, full-auto)`);
        return deny.id;
      }
      // No deny option means the CLI left us no safe choice. Never fall through to auto-approve.
      this.host.onEvent('approval', `${this.host.role}: refused "${a.title}" (read-only role, no deny option)`);
      throw new Error(`${this.host.role}: read-only role cannot approve "${a.title}" without a deny option`);
    }
    this.host.onEvent('approval', `${this.host.role}: auto-approved "${a.title}" (full-auto)`);
    return a.autoOption!;
  }

  addApproval(a: Approval): Promise<string> {
    if (this.host.autoApprove && a.autoOption) {
      try {
        return Promise.resolve(this.autoChoice(a));
      } catch (e) {
        return Promise.reject(e);
      }
    }
    this.host.onEvent('approval', `${this.host.role}: waiting for approval: ${a.title}`);
    // Overlapping requests (two tool permissions, a dialog behind a permission) share the state from before the
    // first one. Capturing `this.state` per request would make the last one restore "waiting" and leave the agent
    // marked working when it was idle or starting beforehand.
    const prev = this.approvals.size ? (this.approvalBase ?? this.state) : this.state;
    if (!this.approvals.size) this.approvalBase = prev;
    return new Promise((resolve, reject) => {
      const settle = () => {
        if (this.state === 'waiting' && this.approvals.size === 0) {
          const restore = this.approvalBase ?? prev;
          this.approvalBase = null;
          this.setState(restore === 'waiting' ? 'working' : restore, null);
        }
      };
      this.approvals.set(a.id, {
        ...a,
        resolve: (o) => {
          settle();
          resolve(o);
        },
        reject: (e) => {
          settle();
          reject(e);
        },
      });
      this.setState('waiting', a.title);
    });
  }

  /** Deny everything still open when the process behind the agent is stopped. */
  denyApprovals() {
    for (const a of [...this.approvals.values()]) {
      const deny = a.options.find((o) => o.kind === 'deny') ?? a.options.find((o) => /^(deny|decline)$/i.test(o.id));
      if (deny) this.resolveApproval(a.id, deny.id);
      else this.rejectApproval(a.id, new Error(`${this.host.role}: approval could not be denied`));
    }
  }

  /** Approve or refuse everything still open (full-auto switched on while something was waiting). */
  autoResolveAll() {
    for (const a of [...this.approvals.values()]) {
      if (!a.autoOption) continue;
      try {
        this.resolveApproval(a.id, this.autoChoice(a));
      } catch (e) {
        this.rejectApproval(a.id, e);
      }
    }
  }

  resolveApproval(id: string, optionId: string) {
    const a = this.approvals.get(id);
    if (!a || !a.options.some((o) => o.id === optionId)) return false;
    this.approvals.delete(id);
    a.resolve(optionId);
    this.host.onStatus();
    return true;
  }

  private rejectApproval(id: string, error: unknown) {
    const a = this.approvals.get(id);
    if (!a) return false;
    this.approvals.delete(id);
    a.reject(error);
    this.host.onStatus();
    return true;
  }

  /** The orchestrator fills in activity, link and retry. */
  status(queue: number): Omit<AgentStatus, 'link' | 'retry'> {
    return {
      role: this.host.role,
      state: this.state,
      adapter: this.config.adapter,
      model: this.config.model,
      transport: this.transport,
      detail: this.detail,
      context: this.context,
      sessionId: this.host.session?.sessionId ?? null,
      queue,
      approvals: [...this.approvals.values()].map(({ resolve: _r, ...a }) => a),
      pendingRestart: this.host.pendingRestart,
      tool: this.tool,
      activity: "",
    };
  }
}

let seq = 0;
export const itemId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

export function chatItem(role: Role, kind: ChatItem['kind'], text: string, extra: Partial<ChatItem> = {}): ChatItem {
  return { id: extra.id ?? itemId(kind), role, kind, text, ts: Date.now(), ...extra };
}
