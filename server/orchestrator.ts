import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { bus } from './bus.ts';
import { BASE_URL } from './config.ts';
import { leftBehind } from './processes.ts';
import * as db from './db.ts';
import { chatItem, type AgentHost, type AgentRuntime, type SubagentEvent, type TurnEnd } from './agents/base.ts';
import { getAdapter, resolveBin } from './adapters/registry.ts';
import { auditorPrompt, developerPrompt, managerPrompt } from './prompts.ts';
import { ensureCodexGuardTrust } from './codexGuard.ts';
import { parseCodexRollout } from './adapters/codexRollout.ts';
import { catalog as skillCatalog } from './skills.ts';
import { guessReset, markLimited } from './usage.ts';
import { execFileSync } from 'node:child_process';
import { classifyCodex, classifyText, kindLabel, MAX_LINKS, RETRY_DELAYS, type Failure } from './fallback.ts';
import { locale, t } from './i18n.ts';
import * as shared from './shared.ts';
import * as mail from './mail.ts';
import { phaseStatus, reworkCount } from './phases.ts';
import { recordClosure } from './gitpoints.ts';
import { ACCEPTED_MESSAGE, CANCELLED_MESSAGE, NUDGE_MESSAGE, planMessage, reviseMessage, stacksMessage } from './planning.ts';
import { checkpoint, criteriaOf, observe, runChecks, tickCriteria, type Checkpoint, type ToolEntry } from './verify.ts';
import {
  ROLE_VIEW,
  ROLES,
  sdBranchLabel,
  type AgentLink,
  type AgentMessage,
  type Attention,
  type AttentionAction,
  type AgentStatus,
  type ChatItem,
  type MessageKind,
  type Party,
  type Project,
  type ProjectSettings,
  type Role,
  type Subagent,
  type Task,
  type TaskStatus,
  type TriggerEvent,
  type PlanningState,
  type StackOption,
} from './types.ts';

/** token -> agent, for the hook and MCP endpoints. */
const agentTokens = new Map<string, { projectId: string; role: Role }>();
export function lookupAgentToken(token: string) {
  return agentTokens.get(token) ?? null;
}

const clip = (s: string | null | undefined, n: number) => (!s ? '' : s.length > n ? s.slice(0, n) + ' …' : s);
const ago = (ts: number) => {
  const s = Math.round((Date.now() - ts) / 1000);
  return s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`;
};
/** A role's name for the user (interface language). */
export const roleLabel = (r: Role) => (r === 'manager' ? t('Yönetici') : r === 'developer' ? t('Yazılımcı') : t('Denetçi'));
const NAME: Record<Party, string> = { manager: 'Manager', developer: 'Developer', auditor: 'Auditor', user: 'User', system: 'SelfDrive' };
/** Default counterpart: manager <-> developer; the auditor reports to the manager. */
const other = (r: Role): Role => (r === 'manager' ? 'developer' : 'manager');
const ZERO = <T,>(v: T): Record<Role, T> => ({ manager: v, developer: v, auditor: v });
/** Node rejects setTimeout delays above this; longer pauses are armed in chunks. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/** How a message looks inside the recipient's context. */
const PAUSE_MARK = '[SelfDrive pause]';
const PAUSE_TEXT =
  `${PAUSE_MARK} The user paused the project. Bring what you are doing to a safe, consistent stopping point: finish or cleanly undo ` +
  'the small step you are in (no half-edited files, no migration or long command left half-done), stop servers or background ' +
  'processes you started unless they must keep running, and start nothing new (no new task, dispatch, subagent or long command). ' +
  'Then end your turn with 2-3 lines: where you stopped and the exact next step. Messages and wake-ups are held until the user resumes.';
const RESUME_TEXT = '[SelfDrive resume] The user resumed the project. Continue exactly where you stopped (see your last note), then carry on as usual.';
const isPauseNotice = (m: AgentMessage) => m.sender === 'system' && m.text.startsWith(PAUSE_MARK);

function render(m: AgentMessage): string {
  const meta = [`from ${NAME[m.sender]}`, m.kind, m.taskId ? `task #${m.taskId}` : null, `msg #${m.id}`].filter(Boolean).join(' · ');
  return `[SelfDrive · ${meta}]\n${m.text}`;
}

/** Everything that runs for one project: its two agents, the mailbox between them and the wake-up logic. */
/**
 * The user's answer to a question from their list, with the question itself. It may come hours later: the agent's
 * context may have been compacted or its session replaced meanwhile, so the answer carries what it is about.
 */
export function answerText(a: Attention, answer: string): string {
  const asked = Date.now() - a.createdAt > 10 * 60_000 ? ` (asked ${ago(a.createdAt)} ago; check whether it still applies)` : '';
  return [
    `The user answered your question #${a.id}${asked}.`,
    `Question: ${clip(a.need, 500)}`,
    a.reason ? `Your reason then: ${clip(a.reason, 1500)}` : '',
    a.options.length ? `Options you offered: ${a.options.join(' | ')}` : '',
    `Answer: ${answer}`,
  ]
    .filter(Boolean)
    .join('\n');
}

/** Open questions the manager may keep on the user's list at once. */
const MAX_USER_ASKS = 10;

export class ProjectRuntime {
  readonly agents: Partial<Record<Role, AgentRuntime>> = {};
  private readonly tokens = {} as Record<Role, string>;
  private autoWakes = 0;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private nextHeartbeat: number | null = null;
  private driveTimer: NodeJS.Timeout | null = null;
  /** Automatic "board has work" wake-ups in a row that changed nothing. */
  private driveStreak = 0;
  private devTurn = { source: 'selfdrive' as 'selfdrive' | 'direct', reported: false, asked: false, startedAt: 0 };
  private lastActivity: Record<Role, number> = ZERO(0);
  /** Who sent what we last put into the developer: the user's own messages do not wake the manager. */
  private lastDevSender: Party = 'system';
  private pumping: Record<Role, boolean> = ZERO(false);
  private pumpAgain: Record<Role, boolean> = ZERO(false);
  /** Roles whose send() is still awaiting the transport: the turn is being handed over, not idle. */
  private inFlight = new Set<Role>();
  /** Claude announces a spawn (PreToolUse) before the subagent id exists (SubagentStart). */
  termSize: Partial<Record<Role, { cols: number; rows: number }>> = {};
  /** The manager handed work over (or asked the user) during its current turn. */
  private managerMoved = false;
  /** The manager's current turn was started by the user typing: they are present, no stall alert needed. */
  private managerTurnByUser = false;
  /** Last thing each agent said at the end of a turn: shows why it stopped. */
  private lastWords: Record<Role, string | null> = ZERO<string | null>(null);
  /** Task the developer was last handed. */
  private currentTask: number | null = null;
  /** Developer question the manager has not answered yet. */
  private pendingQuestion: string | null = null;
  /** Roles whose settings changed mid-turn; restarted (same session) as soon as they are idle. */
  private pendingRestart: Record<Role, boolean> = ZERO(false);
  /** Backup returns deferred by a pause at turn end; applied before taking new work on resume. */
  private pendingReturn: Record<Role, boolean> = ZERO(false);
  private spawnQueue: Record<Role, { description: string; prompt: string; agentType: string }[]> = { manager: [], developer: [], auditor: [] };
  /** Tool calls per agent (most recent last), for the evidence trail. */
  private toolLog: Record<Role, ToolEntry[]> = { manager: [], developer: [], auditor: [] };
  /** Task -> verification step in progress (observing, running checks, auditing). */
  private verifying = new Map<number, string>();
  /** Verifications handed to the auditor (step "denetçi inceliyor"). */
  private auditing = new Set<number>();

  constructor(public project: Project) {
    for (const role of ROLES) {
      const token = randomBytes(18).toString('hex');
      this.tokens[role] = token;
      agentTokens.set(token, { projectId: project.id, role });
    }
    // After a daemon restart no agent is mid-turn any more: a pause that was still settling is complete.
    if (project.hold?.state === 'pausing') {
      this.project = { ...project, hold: { ...project.hold, state: 'paused' } };
      db.projects.setHold(project.id, this.project.hold);
    }
    this.scheduleHoldResume();
    this.scheduleHeartbeat();
  }

  get settings(): ProjectSettings {
    return this.project.settings;
  }

  // ======================= agent lifecycle =======================

  private host(role: Role): AgentHost {
    const rt = this;
    const cfg = () => rt.effective(role);
    return {
      get project() {
        return rt.project;
      },
      role,
      mcpUrl: `${BASE_URL}/mcp/${this.tokens[role]}`,
      hookUrl: `${BASE_URL}/hook/${this.tokens[role]}`,
      get systemPrompt() {
        return rt.systemPrompt(role);
      },
      get session() {
        return db.sessions.get(rt.project.id, role, cfg().adapter);
      },
      get autoApprove() {
        return rt.settings.fullAuto;
      },
      get termSize() {
        return rt.termSize[role] ?? null;
      },
      get livePermission() {
        return rt.settings.agents[role].permission;
      },
      get pendingRestart() {
        return rt.pendingRestart[role];
      },
      saveSession: (id, resumable) => db.sessions.set(rt.project.id, role, cfg().adapter, id, resumable),
      takePickedSession: () => {
        const key = `picked:${rt.project.id}:${role}`;
        const id = db.kv.get<string>(key);
        if (id) db.kv.set(key, null);
        return id || null;
      },
      onStatus: () => {
        this.broadcastStatus(role);
        const a = this.agents[role];
        if (a && (a.state === 'stopped' || a.state === 'error')) this.closeOpenItems(role);
        if (a && (a.state === 'idle' || a.state === 'working')) queueMicrotask(() => void this.pump(role));
        this.onAnyStatus();
      },
      onChat: (item) => this.recordChat(item),
      onChatDelta: (itemId, delta) => bus.send({ type: 'chat-delta', projectId: this.project.id, role, itemId, delta }),
      onPty: (data, reset) =>
        bus.send(reset ? { type: 'pty-reset', projectId: this.project.id, role, data } : { type: 'pty', projectId: this.project.id, role, data }),
      onTurnStart: (source) => this.onTurnStart(role, source),
      onTurnEnd: (info) => this.onTurnEnd(role, info),
      onCompact: (phase) => {
        this.event('compact', `${role}: context compaction ${phase === 'start' ? 'started' : 'finished'}`);
        if (phase === 'done') this.fire('compact', `${role} compacted its context`);
      },
      onEvent: (type, text) => this.event(type, text),
      onLimit: (info) => this.onLimit(role, info),
      onFailure: (f) => this.onFailure(role, f),
      onSubagent: (ev) => this.onSubagent(role, ev),
      onToolDone: (t) => {
        const log = this.toolLog[role];
        log.push({ ...t, ts: Date.now() });
        if (log.length > 800) log.splice(0, log.length - 800);
      },
      runningSubagents: () => db.subagents.list(rt.project.id, 100).filter((s) => s.role === role && s.status === 'running').length,
      turnSettled: () => (role === 'developer' && (this.devTurn.reported || this.devTurn.asked)) || this.deliverable(role).some((m) => m.wake),
    };
  }

  systemPrompt(role: Role) {
    if (role === 'auditor') return auditorPrompt(this.project, this.settings);
    return role === 'manager' ? managerPrompt(this.project, this.settings) : developerPrompt(this.project, this.settings);
  }

  /** The agents this project uses: the auditor only when switched on. */
  activeRoles(): Role[] {
    return ROLES.filter((r) => r !== 'auditor' || this.settings.auditor);
  }

  mcpUrl(role: Role) {
    return `${BASE_URL}/mcp/${this.tokens[role]}`;
  }

  async startAgent(role: Role) {
    // A role the project does not use has no adapter, prompt or board authority. The HTTP agent route and
    // old restart plans must not revive the auditor after the user switched it off.
    if (role === 'auditor' && !this.settings.auditor) throw new Error(t('bu projede denetçi yok'));
    const existing = this.agents[role];
    if (existing) {
      // The process behind an agent object that stopped or failed is gone. Start (the only button the
      // UI offers for a non-running agent) and Resume must open a fresh process, not hand the dead
      // object back and leave the agent unrecoverable. Removed synchronously, so a second click cannot
      // create a second process; the old object is closed in the background.
      if (existing.state !== 'stopped' && existing.state !== 'error') return existing;
      delete this.agents[role];
      void existing.stop().catch(() => {});
    }
    this.closeSubagents(role);
    const config = this.effective(role);
    const adapter = getAdapter(config.adapter);
    if (!adapter) throw new Error(`unknown adapter "${config.adapter}"`);
    const bin = resolveBin(adapter.command);
    if (!bin) throw new Error(`${adapter.name} is not installed (${adapter.command} not on PATH)`);
    const view = adapter.views.includes(ROLE_VIEW[role]) ? ROLE_VIEW[role] : adapter.views[0];
    const agent = adapter.create(view, this.host(role), { ...config }, bin);
    this.agents[role] = agent;
    this.setRunning(true);
    this.event('agent', `${role}: starting ${adapter.name}${config.model ? ` (${config.model})` : ''} as ${agent.transport}`);
    // Codex runs SelfDrive's destructive-command guard hook only once it trusts it (server/codexGuard.ts).
    if (adapter.id === 'codex') await ensureCodexGuardTrust(bin, (m) => this.event('notice', m));
    await agent.start();
    return agent;
  }

  /** The agent is gone or its turn is over: nothing of it can still be running. */
  private closeOpenItems(role: Role) {
    for (const it of db.chat.closeRunning(this.project.id, role)) bus.send({ type: 'chat', projectId: this.project.id, item: it });
  }

  /** A subagent cannot outlive the agent process that spawned it: close what its dead process left running. */
  private closeSubagents(role: Role) {
    for (const s of db.subagents.closeStale(this.project.id, role, 'lost track (agent stopped)'))
      bus.send({ type: 'subagent', projectId: this.project.id, subagent: s });
  }

  async stopAgent(role: Role) {
    // A retry is a future wake-up for this very agent. Leaving it armed would start a stopped agent again
    // (or queue a dead role's message) when the backoff expires.
    this.clearRetry(role);
    // Same for a settings restart deferred until this turn ends: a pause (or any other stop) must cancel it,
    // otherwise the timer resumes an agent the user just stopped. The next start already uses the new settings.
    this.pendingRestart[role] = false;
    this.pendingReturn[role] = false;
    // An audit whose auditor is gone has no owner. Releasing it here is what keeps drive() and the stall
    // check from waiting for a verdict that can never arrive (`verifying.size` gates both) — the same rule
    // the auditor-off settings path states. Before the early return, so a crash-then-stop still releases it.
    if (role === 'auditor') for (const taskId of [...this.auditing]) this.setVerifying(taskId, null);
    const a = this.agents[role];
    if (!a) return;
    await a.stop();
    delete this.agents[role];
    this.closeSubagents(role);
    this.closeOpenItems(role);
    this.broadcastStatus(role);
    this.onAnyStatus();
  }

  async restartAgent(role: Role, opts: { fresh?: boolean } = {}) {
    this.pendingRestart[role] = false;
    await this.stopAgent(role);
    if (opts.fresh) db.sessions.clear(this.project.id, role, this.effective(role).adapter);
    await this.startAgent(role);
  }

  private setRunning(running: boolean) {
    if (this.project.running === running) return;
    this.project = { ...this.project, running, lastActiveAt: Date.now() };
    db.projects.setRunning(this.project.id, running);
    bus.send({ type: 'projects', projects: db.projects.list() });
    this.scheduleHeartbeat();
  }

  /** One-click resume: both agents back on their saved sessions, pending messages delivered. */
  async run() {
    this.setRunning(true);
    this.autoWakes = 0;
    this.driveStreak = 0;
    // An agent whose saved session last saw a pause should not go on believing it is still paused.
    const wasPaused = this.project.hold ? [] : this.activeRoles().filter((r) => db.sessions.get(this.project.id, r, this.effective(r).adapter)?.resumable);
    for (const r of wasPaused) this.post({ sender: 'system', recipient: r, kind: 'system', text: RESUME_TEXT, wake: false });
    for (const role of this.activeRoles()) {
      try {
        await this.startAgent(role);
      } catch (err: any) {
        this.event('error', `${role}: ${err.message}`);
      }
    }
    // Starting only brings the agents back on their sessions; it does not start a turn by itself.
    // Messages that were already waiting are still delivered.
    for (const r of ROLES) void this.pump(r);
    this.event('project', 'project resumed');
    this.scheduleDrive();
  }

  /** Roles whose agent process is up right now. */
  runningRoles(): Role[] {
    return ROLES.filter((r) => {
      const st = this.agents[r]?.state;
      return st && st !== 'stopped' && st !== 'error';
    });
  }

  /** Bring back exactly these agents on their saved sessions (after a safe restart); waiting mail is pumped. */
  async resumeRoles(roles: Role[]) {
    this.setRunning(true);
    for (const role of roles) await this.startAgent(role).catch((e) => this.event('error', `${role}: ${e.message}`));
    for (const r of ROLES) void this.pump(r);
    this.scheduleDrive();
  }

  async pause() {
    this.setRunning(false);
    if (this.driveTimer) clearTimeout(this.driveTimer);
    for (const role of ROLES) await this.stopAgent(role);
    this.event('project', 'project paused; pending messages are kept');
  }

  async updateSettings(next: ProjectSettings) {
    const prev = this.settings;
    this.project = { ...this.project, settings: next };
    db.projects.update(this.project.id, { settings: next });
    if (prev.heartbeatMin !== next.heartbeatMin) this.scheduleHeartbeat();
    if ((!prev.autopilot && next.autopilot) || (!prev.fullAuto && next.fullAuto)) {
      this.autoWakes = 0;
      this.driveStreak = 0;
      for (const r of ROLES) void this.pump(r);
      this.scheduleDrive();
    }
    if (!prev.fullAuto && next.fullAuto) for (const r of ROLES) this.agents[r]?.autoResolveAll();
    if (prev.auditor && !next.auditor) {
      await this.stopAgent('auditor');
      // An audit that can no longer finish has no owner: clear its badge instead of pinning the task in UI.
      for (const taskId of [...this.auditing]) this.setVerifying(taskId, null);
    }
    // Switching the auditor on starts it only alongside agents that are actually running;
    // otherwise it starts with the others on the next Start/Resume.
    if (!prev.auditor && next.auditor && (this.agents.manager || this.agents.developer))
      await this.startAgent('auditor').catch((e) => this.event('error', `auditor: ${e.message}`));
    const linksOf = (s: ProjectSettings, role: Role) => {
      const { fallbacks, ...primary } = s.agents[role];
      return [primary, ...(fallbacks ?? [])].slice(0, MAX_LINKS);
    };
    const sameLink = (a: { adapter: string; model: string | null; effort: string | null; permission: string }, b: typeof a) =>
      a.adapter === b.adapter && a.model === b.model && a.effort === b.effort && a.permission === b.permission;
    for (const role of ROLES) {
      // Editing an unused backup does not restart the agent; editing the link that runs now does.
      const before = linksOf(prev, role);
      const after = linksOf(next, role);
      const running = before[Math.min(this.linkIdx[role], before.length - 1)];
      // A deleted or inserted earlier fallback shifts positions. Keep the same link selected if it is still
      // in the chain; only when the active link itself disappeared past the end do we fall back to primary.
      const stillAt = after.findIndex((l) => sameLink(l, running));
      if (stillAt >= 0) this.linkIdx[role] = stillAt;
      else if (this.linkIdx[role] >= after.length) this.linkIdx[role] = 0;
      const changed =
        !sameLink(running, after[Math.min(this.linkIdx[role], after.length - 1)]) ||
        prev.instructions[role] !== next.instructions[role] ||
        (prev.promptOverride?.[role] ?? '') !== (next.promptOverride?.[role] ?? '') ||
        JSON.stringify(prev.servers ?? []) !== JSON.stringify(next.servers ?? []) ||
        prev.fullAuto !== next.fullAuto ||
        JSON.stringify(prev.skills) !== JSON.stringify(next.skills) ||
        prev.auditor !== next.auditor;
      if (!changed || !this.agents[role]) continue;
      // A paused project is not a place to start new processes: the unhold path applies deferred restarts
      // before it delivers messages, so the new settings reach the agent at the same safe point.
      if (this.project.hold) {
        this.pendingRestart[role] = true;
        this.event('agent', `${role}: settings changed while paused; it restarts when the project resumes`);
        this.broadcastStatus(role);
        continue;
      }
      // The system prompt is fixed at launch; restart (same session) so the change reaches the agent.
      if (this.agents[role]!.state !== 'working') {
        this.event('agent', `${role}: settings changed, restarting on the same session`);
        await this.restartAgent(role);
      } else {
        this.pendingRestart[role] = true;
        this.event('agent', `${role}: settings changed while it works; it restarts on the same session when this turn ends`);
        this.broadcastStatus(role);
      }
    }
    this.broadcastRuntime();
  }

  async dispose() {
    if (this.heartbeatTimer) clearTimeout(this.heartbeatTimer);
    if (this.driveTimer) clearTimeout(this.driveTimer);
    if (this.holdResumeTimer) clearTimeout(this.holdResumeTimer);
    this.holdResumeTimer = null;
    for (const role of ROLES) {
      const retry = this.retryState[role];
      if (retry) clearTimeout(retry.timer);
      this.retryState[role] = null;
    }
    for (const role of ROLES) {
      const a = this.agents[role];
      if (a) await a.stop();
      delete this.agents[role];
    }
    for (const role of ROLES) agentTokens.delete(this.tokens[role]);
  }

  // ======================= mailbox =======================

  /** Persist a message for an agent and try to deliver it. */
  // ======================= projelendirme (planning) =======================

  private setPlanning(planning: Project['planning']) {
    this.project = { ...this.project, planning };
    db.projects.setPlanning(this.project.id, planning);
    bus.send({ type: 'projects', projects: db.projects.list() });
    this.broadcastStatus('manager');
  }

  /** In planning mode until the user accepts: no dispatches, no heartbeat or full-auto drive. */
  get planningActive() {
    const st = this.project.planning?.stage;
    return !!st && st !== 'accepted';
  }

  private planNudges = 0;

  private async askManager(text: string) {
    await this.startAgent('manager').catch((e) => this.event('error', `manager: ${e.message}`));
    this.setRunning(true);
    this.planNudges = 0;
    this.post({ sender: 'user', recipient: 'manager', kind: 'user', text, steer: true });
  }

  /** Wizard step 2: the manager proposes stacks (plan_stacks). */
  async planningStacks(brief: PlanningState['brief']) {
    if (!brief?.goal?.trim()) throw new Error(t('Projenin ne yapacağını yaz'));
    const now = Date.now();
    this.setPlanning({ stage: 'stacks', brief, stackOptions: [], stack: null, round: 0, plan: null, feedback: [], startedAt: this.project.planning?.startedAt ?? now, updatedAt: now });
    this.event('planning', 'stack options requested');
    await this.askManager(stacksMessage(brief));
  }

  submitStacks(options: StackOption[]) {
    const p = this.project.planning;
    if (!p || p.stage !== 'stacks') throw new Error('No stack options were asked for right now.');
    this.setPlanning({ ...p, stage: 'choose', stackOptions: options.slice(0, 4), updatedAt: Date.now() });
    this.event('planning', `${options.length} stack option(s) proposed`);
    return 'The options are on the user\'s screen. Wait: you get a message when they choose and the planning starts.';
  }

  /** Wizard step 3: the manager plans with the chosen stack. */
  async planningStart(brief: PlanningState['brief'], stack: string | null) {
    if (!brief?.goal?.trim()) throw new Error(t('Projenin ne yapacağını yaz'));
    const prev = this.project.planning;
    const now = Date.now();
    const p: PlanningState = { stage: 'planning', brief, stackOptions: prev?.stackOptions ?? [], stack: stack?.trim() || null, round: 1, plan: null, feedback: [], startedAt: prev?.startedAt ?? now, updatedAt: now };
    this.setPlanning(p);
    this.event('planning', `planning started${p.stack ? ` (${clip(p.stack, 80)})` : ''}`);
    await this.askManager(planMessage(p));
  }

  submitPlan(plan: NonNullable<PlanningState['plan']>) {
    const p = this.project.planning;
    if (!p || p.stage !== 'planning') throw new Error('There is no plan being made right now.');
    this.setPlanning({ ...p, stage: 'review', plan, updatedAt: Date.now() });
    this.event('planning', `plan submitted for review (round ${p.round}): ${plan.checks.filter((c) => !c.ok).length} failing check(s)`);
    return 'The plan is on the user\'s screen. Wait: they either accept it or send changes.';
  }

  async planningRevise(feedback: string) {
    const p = this.project.planning;
    if (!p || p.stage !== 'review') throw new Error(t('Plan incelemede değil'));
    if (!feedback.trim()) throw new Error(t('Ne değişsin?'));
    const next: PlanningState = { ...p, stage: 'planning', round: p.round + 1, feedback: [...p.feedback, feedback.trim()], updatedAt: Date.now() };
    this.setPlanning(next);
    this.event('planning', `user asked for changes (round ${next.round})`);
    await this.askManager(reviseMessage(next, feedback));
  }

  async planningAccept() {
    const p = this.project.planning;
    if (!p || p.stage !== 'review') throw new Error(t('Kabul edilecek bir plan yok'));
    this.setPlanning({ ...p, stage: 'accepted', updatedAt: Date.now() });
    this.event('planning', 'user accepted the plan; execution starts');
    if (!this.settings.autopilot) await this.updateSettings({ ...this.settings, autopilot: true });
    await this.askManager(ACCEPTED_MESSAGE);
    this.scheduleDrive();
  }

  async planningCancel() {
    if (!this.project.planning) return;
    const was = this.planningActive;
    this.setPlanning(null);
    this.event('planning', 'planning wizard closed');
    if (was && this.agents.manager) this.post({ sender: 'user', recipient: 'manager', kind: 'note', wake: false, text: CANCELLED_MESSAGE });
  }

  // ======================= pause (hold) =======================

  private setHold(hold: Project['hold']) {
    this.project = { ...this.project, hold };
    db.projects.setHold(this.project.id, hold);
    bus.send({ type: 'projects', projects: db.projects.list() });
    for (const r of ROLES) this.broadcastStatus(r);
    this.broadcastRuntime();
  }

  busyRoles(): Role[] {
    return ROLES.filter((r) => {
      const st = this.agents[r]?.state;
      // 'waiting' is mid-turn: the agent holds a tool call that runs as soon as the approval is answered,
      // so a pause must wait for it (and "Stop now" must cut it) like any other running turn.
      return st === 'working' || st === 'starting' || st === 'waiting' || this.inFlight.has(r);
    });
  }

  /**
   * The user's pause: agents mid-turn are asked to reach a safe point and stop; nothing else is delivered
   * (mail between agents, wake-ups, heartbeats, full-auto, stall alerts) until resume. The user's own messages still go through.
   */
  async hold(force = false, why: { reason?: 'user' | 'limit' | 'memory'; resumeAt?: number | null; note?: string | null; alsoResume?: Role[] } = {}) {
    if (this.project.hold && !force) return;
    if (this.driveTimer) clearTimeout(this.driveTimer);
    this.driveTimer = null;
    const busy = this.busyRoles();
    if (!this.project.hold) {
      const interrupted = [...new Set([...busy, ...(why.alsoResume ?? [])])];
      this.setHold({
        state: busy.length ? 'pausing' : 'paused',
        since: Date.now(),
        interrupted,
        reason: why.reason ?? 'user',
        resumeAt: why.resumeAt ?? null,
        note: why.note ?? null,
      });
      for (const r of busy) {
        if (this.agents[r]?.canSteer) this.post({ sender: 'system', recipient: r, kind: 'system', wake: false, steer: true, text: PAUSE_TEXT });
      }
      this.event('project', `paused (${why.reason ?? 'user'})${busy.length ? `; ${busy.join(', ')} bringing work to a safe point` : ''}${why.note ? ` — ${why.note}` : ''}`);
      this.scheduleHoldResume();
    }
    if (force) {
      // "Stop now": cut the running turns instead of waiting for a safe point.
      for (const r of busy) await this.agents[r]?.interrupt().catch(() => {});
      this.event('project', `pause forced: ${busy.join(', ') || 'nothing'} interrupted`);
    }
    this.checkHold();
  }

  private holdResumeTimer: NodeJS.Timeout | null = null;
  /** A pause with resumeAt (usage limit, memory) lifts itself; survives daemon restarts via the stored hold. */
  private scheduleHoldResume() {
    if (this.holdResumeTimer) clearTimeout(this.holdResumeTimer);
    this.holdResumeTimer = null;
    const at = this.project.hold?.resumeAt;
    if (!at) return;
    const arm = (remaining: number) => {
      const delay = Math.max(1000, Math.min(remaining, MAX_TIMER_MS));
      this.holdResumeTimer = setTimeout(
        () => {
          this.holdResumeTimer = null;
          const h = this.project.hold;
          if (!h || h.resumeAt !== at) return;
          // A clamped timer fires before a long reset: arm the remaining delay instead of resuming early.
          const left = remaining - delay;
          if (left > 0) {
            arm(left);
            return;
          }
          this.event('project', `automatic resume (${h.reason ?? 'user'} pause ended)`);
          void this.unhold('auto');
        },
        delay,
      );
    };
    arm(at - Date.now());
  }

  /** An agent hit its AI's usage limit: the whole project waits for the reset, then goes on by itself. */
  onLimit(role: Role, info: { provider: string; text: string; resetsAt: number | null }) {
    const known = info.provider === 'claude' || info.provider === 'codex' ? (info.provider as 'claude' | 'codex') : null;
    const resetsAt = info.resetsAt ?? (known ? guessReset(known) : null);
    // Unknown reset: try again in 30 minutes (another limit hit simply pauses again).
    const resumeAt = (resetsAt ?? Date.now() + 30 * 60_000) + 90_000;
    if (known) markLimited(known, resumeAt);
    const name = info.provider === 'claude' ? 'Claude' : info.provider === 'codex' ? 'Codex' : (getAdapter(info.provider)?.name ?? info.provider);
    const when = new Date(resumeAt).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
    const note = resetsAt
      ? t('{name} kullanım limiti doldu ({role}); {time}\'de kendiliğinden devam edecek', { name, role: roleLabel(role), time: when })
      : t('{name} kullanım limiti doldu ({role}); sıfırlanma saati bilinmiyor, {time}\'de kendiliğinden devam edecek', { name, role: roleLabel(role), time: when });
    this.event('limit', `${role}: ${clip(info.text, 200)} → resume at ${new Date(resumeAt).toISOString()}`);
    const h = this.project.hold;
    if (h?.reason === 'user') return; // the user's own pause wins; they resume by hand
    if (h) {
      // A memory pause is automatic: a real usage limit must outlive it, or the calm watchdog would resume
      // agents into an exhausted provider. An existing limit only moves when this reset is later.
      if (h.reason === 'memory' || (h.resumeAt ?? 0) < resumeAt) {
        this.setHold({ ...h, reason: 'limit', resumeAt: Math.max(h.resumeAt ?? 0, resumeAt), note, interrupted: [...new Set([...h.interrupted, role])] });
        this.scheduleHoldResume();
      }
      return;
    }
    void this.hold(false, { reason: 'limit', resumeAt, note, alsoResume: [role] });
  }

  private checkHold() {
    const h = this.project.hold;
    if (h?.state !== 'pausing' || this.busyRoles().length) return;
    this.setHold({ ...h, state: 'paused' });
    this.event('project', 'paused: every agent stopped at a safe point');
  }

  async unhold(by: 'user' | 'auto' = 'user') {
    const h = this.project.hold;
    if (!h) return;
    // Pause notices a busy agent never got are pointless now.
    const stale = ROLES.flatMap((r) => db.messages.pending(this.project.id, r)).filter(isPauseNotice);
    if (stale.length) db.messages.markDelivered(stale.map((m) => m.id));
    this.setHold(null);
    if (this.holdResumeTimer) clearTimeout(this.holdResumeTimer);
    this.holdResumeTimer = null;
    this.autoWakes = 0;
    this.driveStreak = 0;
    this.event('project', `resumed ${by === 'auto' ? 'automatically' : 'by the user'} after ${ago(h.since)}`);
    for (const r of h.interrupted) if (this.agents[r]) this.post({ sender: 'system', recipient: r, kind: 'system', text: RESUME_TEXT });
    // A backup return that matured while held must happen before the agent takes new work. When the
    // primary is still blocked, tryReturn leaves the backup in place; a settings restart applied below
    // then uses the link that actually runs.
    for (const r of ROLES) {
      if (!this.pendingReturn[r]) continue;
      this.pendingReturn[r] = false;
      await this.tryReturn(r);
    }
    // A settings restart that matured while the project was held must reach the agent before it takes new work.
    for (const r of ROLES) {
      if (!this.pendingRestart[r]) continue;
      if (this.agents[r]) await this.restartAgent(r).catch((e: any) => this.event('error', `${r}: ${e.message}`));
      else this.pendingRestart[r] = false;
    }
    for (const r of ROLES) void this.pump(r);
    for (const [taskId, claim] of this.deferredVerify.splice(0)) void this.verifyPipeline(taskId, claim);
    this.scheduleHeartbeat();
    this.scheduleDrive();
  }

  post(m: { sender: Party; recipient: Role; kind: MessageKind; text: string; taskId?: number | null; wake?: boolean; steer?: boolean }, pump = true): AgentMessage {
    const msg = db.messages.add(this.project.id, m);
    bus.send({ type: 'message', projectId: this.project.id, message: msg });
    if (m.sender === 'user' && m.recipient === 'manager' && m.kind === 'user')
      this.recordChat(chatItem('manager', 'user', m.text, { id: `msg-${msg.id}`, from: 'user', status: 'pending' }));
    this.broadcastStatus(m.recipient);
    this.broadcastRuntime();
    if (pump) void this.pump(m.recipient);
    return msg;
  }

  private describeDelivery(msg: AgentMessage): string {
    const cur = db.messages.get(msg.id)!;
    const a = this.agents[msg.recipient];
    if (cur.status === 'delivered') return `Delivered to the ${msg.recipient} (msg #${msg.id}).`;
    if (!a) return `Queued as msg #${msg.id}; the ${msg.recipient} is not running and gets it when it starts.`;
    if (!cur.wake) return `Queued as msg #${msg.id}; it reaches the ${msg.recipient} with its next turn.`;
    return `Queued as msg #${msg.id}; the ${msg.recipient} is ${a.state} and gets it as soon as its current turn ends.`;
  }

  /**
   * Hand pending messages to an agent.
   * Idle: everything pending goes in one turn (if anything in it is worth a turn).
   * Busy: only steer messages, when the transport can fold them into the running turn.
   */
  async pump(role: Role): Promise<void> {
    if (this.pumping[role]) {
      this.pumpAgain[role] = true;
      return;
    }
    this.pumping[role] = true;
    try {
      do {
        this.pumpAgain[role] = false;
        await this.pumpOnce(role);
      } while (this.pumpAgain[role]);
    } finally {
      this.pumping[role] = false;
    }
  }

  /** Messages waiting for a role that may go in now. */
  private deliverable(role: Role): AgentMessage[] {
    const pending = db.messages.pending(this.project.id, role);
    // Paused: only the user's own words and the pause notice itself get through; the rest waits for resume.
    // A generated wake is posted with sender 'user' so it can start a stopped agent, but its kind is 'system':
    // wake-ups are held during a pause, unlike a message the user actually wrote.
    return this.project.hold ? pending.filter((m) => (m.sender === 'user' && m.kind !== 'system') || isPauseNotice(m)) : pending;
  }

  private async pumpOnce(role: Role) {
    const pending = this.deliverable(role);
    if (!pending.length) return;
    const agent = this.agents[role];
    // The turn is only held open by background commands (a wait loop, a dev server): new work ends it, and the
    // agent goes idle and pumps again. The commands keep running.
    if (agent?.state === 'working' && pending.some((m) => m.wake) && agent.endBackgroundWait?.('new work is waiting')) return;
    const fromUser = pending.some((m) => m.sender === 'user' && m.wake);
    if (!agent) {
      const worth = pending.some((m) => m.wake);
      if (worth && (this.project.running || fromUser)) await this.startAgent(role).catch((e) => this.event('error', `${role}: ${e.message}`));
      return; // it pumps again once it reports idle
    }
    let batch: AgentMessage[] = [];
    if (agent.state === 'idle') {
      const worthATurn = pending.some((m) => m.wake && (m.sender === 'user' || m.kind === 'resume' || role !== 'manager' || this.settings.autopilot));
      if (!worthATurn) return;
      if (role === 'manager' && !fromUser) {
        const max = this.settings.maxAutoWakes;
        if (max > 0 && this.autoWakes >= max) {
          this.event('fuse', `autopilot paused: ${this.autoWakes} automatic wake-ups without user input (fuse ${max})`);
          await this.updateSettings({ ...this.settings, autopilot: false });
          bus.send({ type: 'projects', projects: db.projects.list() });
          // Never stop silently: say why, show what is waiting, let the user decide.
          if (!db.attention.open(this.project.id).some((a) => a.action?.type === 'fuse')) {
            const waiting = pending.filter((m) => m.wake).map((m) => `- ${NAME[m.sender]}: ${clip(m.text.split('\n')[0], 140)}`);
            this.requestUser(
              'manager',
              t(
                'Otomatik uyandırma sigortası attı: yönetici sen bir şey yazmadan art arda {n} kez uyandırıldı (sınır {limit}). Masrafı ve kontrolsüz döngüyü önlemek için otopilot kapatıldı; yönetici bu yüzden duruyor.\n\nYöneticiyi bekleyenler:\n{waiting}',
                { n: this.autoWakes, limit: max, waiting: waiting.join('\n') || t('- (yok)') },
              ),
              t('Yönetici devam etsin mi?'),
              [],
              true,
              { type: 'fuse', wakes: this.autoWakes, max },
            );
          }
          return;
        }
        this.autoWakes++;
      }
      batch = pending;
    } else if (agent.state === 'working' && agent.canSteer) {
      // Not while waiting: the approval dialog owns the terminal, so steering text would be typed into the
      // permission prompt. The message stays pending and is delivered when the turn resumes (as delivery says).
      batch = pending.filter((m) => m.steer);
      // A settings restart waits for this turn to end, and every steered note extends the turn: with a busy
      // manager it never ends and the new settings never apply. Only the user's words and the pause notice go
      // in; the rest is delivered right after the restart (onTurnEnd pumps again).
      if (this.pendingRestart[role]) batch = batch.filter((m) => m.sender === 'user' || isPauseNotice(m));
    }
    if (!batch.length) return;

    const idleAtDelivery = agent.state === 'idle';
    const onlyUser = batch.every((m) => m.sender === 'user');
    let text = onlyUser && batch.length === 1 ? batch[0].text : batch.map(render).join('\n\n');
    if (role === 'manager' && !onlyUser && idleAtDelivery) text += `\n\n${this.snapshot('manager')}`;

    // Marked delivered only once the transport took the batch. A rejected send (the CLI is gone, Codex
    // refuses turn/start on a usage limit) must leave the messages pending, or nobody learns they were
    // never handed over and no later pump retries them.
    this.inFlight.add(role);
    try {
      await agent.send(text);
    } catch (err: any) {
      // The handover failed: the role is not busy any more, so a hold triggered by this failure (a usage limit)
      // must not treat it as a mid-turn agent and post a pause notice the failed transport can never deliver.
      this.inFlight.delete(role);
      this.event('error', `${role}: delivery failed (${err.message}); the messages stay pending`);
      this.lastActivity[role] = Date.now();
      this.broadcastStatus(role);
      this.broadcastRuntime();
      // The transport refused the batch. A provider failure (Codex turn/start: usage limit, overload, auth,
      // unknown model) must take the same retry / fallback / limit-pause path as a failed turn; a plain
      // delivery error (the transport is gone) stays a task error and waits for the next pump.
      const info =
        (err as any)?.codexErrorInfo ??
        (err as any)?.rpcError?.codexErrorInfo ??
        (err as any)?.rpcError?.data?.codexErrorInfo;
      const f = info ? classifyCodex(info, String(err?.message ?? err)) : classifyText(String(err?.message ?? err));
      if (f.kind !== 'task' || f.badModel) this.onFailure(role, f);
      return;
    } finally {
      this.inFlight.delete(role);
    }
    const delivered = db.messages.markDelivered(batch.map((m) => m.id));
    for (const m of delivered) bus.send({ type: 'message', projectId: this.project.id, message: m });
    if (role === 'manager') {
      const userTurn = delivered.some((m) => m.sender === 'user');
      // A user message steered into a running turn makes that turn user-driven too; only a fresh
      // idle delivery without user words clears the marker.
      if (userTurn || idleAtDelivery) this.managerTurnByUser = userTurn;
      for (const m of delivered.filter((m) => m.sender === 'user' && m.kind === 'user'))
        this.recordChat(chatItem('manager', 'user', m.text, { id: `msg-${m.id}`, from: 'user', status: 'delivered', ts: m.createdAt }));
      const auto = delivered.filter((m) => !(m.sender === 'user' && m.kind === 'user'));
      if (auto.length)
        this.recordChat(
          chatItem('manager', 'user', auto.map(render).join('\n\n'), {
            from: auto.every((m) => m.sender === 'developer') ? 'developer' : 'system',
          }),
        );
      this.event('wake', `manager ← ${delivered.map((m) => `${NAME[m.sender]} ${m.kind}`).join(', ')}`);
    } else {
      this.lastDevSender = onlyUser ? 'user' : (batch.find((m) => m.sender !== 'user')?.sender ?? 'system');
      this.event('deliver', `developer ← ${delivered.map((m) => `${NAME[m.sender]} ${m.kind}`).join(', ')}`);
    }
    this.lastActivity[role] = Date.now();
    this.broadcastStatus(role);
    this.broadcastRuntime();
  }

  // ======================= user input =======================

  async userMessage(role: Role, text: string) {
    return this.describeDelivery(this.postUserMessage(role, text));
  }

  /** The user's message from outside the screen (Telegram): same delivery; returns the stored message. */
  postUserMessage(role: Role, text: string): AgentMessage {
    if (role === 'auditor' && !this.settings.auditor) throw new Error(t('this project has no auditor'));
    this.autoWakes = 0;
    this.driveStreak = 0;
    this.setRunning(true);
    return this.post({ sender: 'user', recipient: role, kind: 'user', text, steer: true });
  }

  // ======================= turns =======================

  private onTurnStart(role: Role, source: 'selfdrive' | 'direct') {
    this.lastActivity[role] = Date.now();
    if (role === 'manager') this.managerMoved = false;
    if (role === 'developer') {
      if (source === 'selfdrive' && this.lastDevSender === 'user') source = 'direct';
      this.devTurn = { source, reported: false, asked: false, startedAt: Date.now() };
      if (source === 'direct') this.autoWakes = 0;
    }
  }

  private onTurnEnd(role: Role, info: TurnEnd) {
    this.lastActivity[role] = Date.now();
    this.closeOpenItems(role);
    // Ended on a provider failure we already handle (retry, next link, limit pause): no "ended without report" etc.
    if (this.failedTurn[role]) {
      this.failedTurn[role] = null;
      this.broadcastStatus(role);
      this.checkHold();
      return;
    }
    this.clearRetry(role);
    // A backup finished its turn/task: back to the primary (the developer only after its task is reported).
    // A settings change made during that turn must share the same restart, not schedule a second one.
    const returning = this.linkIdx[role] > 0 && (role !== 'developer' || this.returnAfterTurn[role]);
    const restartPending = this.pendingRestart[role];
    if (returning || restartPending) {
      if (restartPending) this.event('agent', `${role}: turn ended, restarting with the new settings`);
      setTimeout(async () => {
        // A pause must not start an agent behind the user's back. Keep the flag for resume, when
        // unhold() applies the new settings before normal delivery work.
        if (this.project.hold) {
          // The backup must go back to the primary before it takes new work after the pause.
          if (returning) this.pendingReturn[role] = true;
          this.broadcastStatus(role);
          return;
        }
        // tryReturn restarts the role itself when it can go back to the primary; only restart
        // separately when no return happened or the primary was still blocked.
        if (returning) await this.tryReturn(role);
        if (this.pendingRestart[role]) await this.restartAgent(role).catch((e: any) => this.event('error', `${role}: ${e.message}`));
        // A restart deferred this turn's normal delivery work; do it now that the agent is idle again.
        if (restartPending) {
          void this.pump(role);
          this.scheduleDrive();
          this.checkHold();
        }
      }, 1500);
    }
    if (info.lastMessage?.trim()) this.lastWords[role] = info.lastMessage.trim().replace(/\s+/g, ' ');
    if (role === 'developer') {
      const t = this.devTurn;
      this.event('turn', `developer finished a turn (${ago(t.startedAt || Date.now())})${t.reported ? ', with report' : ''}${t.asked ? ', with question' : ''}`);
      this.fire('developer_turn_end', info.lastMessage ?? '');
      const last = clip(info.lastMessage, 6000) || '(no text captured)';
      if (t.source === 'direct' && !t.reported && !t.asked) {
        // The user drove the developer by hand: let the manager know, without waking it.
        this.post({ sender: 'system', recipient: 'manager', kind: 'note', wake: false, text: `The user worked with the developer directly. Developer's last message:\n${last}` });
      } else if (t.reported || t.asked) {
        this.post({ sender: 'system', recipient: 'manager', kind: 'system', text: `The developer finished its turn. Its final message:\n${last}` });
      } else {
        this.post({
          sender: 'system',
          recipient: 'manager',
          kind: 'system',
          text: `The developer ended its turn without calling report. Its last message:\n${last}\nDecide the next step (review, dispatch, or ask it to report).`,
        });
      }
      this.devTurn.reported = this.devTurn.asked = false;
    } else {
      this.fire('manager_turn_end', info.lastMessage ?? '');
      this.checkManagerStall(info.lastMessage);
    }
    if (restartPending) return;
    void this.pump(role);
    this.scheduleDrive();
    this.checkHold();
  }

  // ======================= heartbeat & full-auto drive =======================

  private scheduleHeartbeat() {
    if (this.heartbeatTimer) clearTimeout(this.heartbeatTimer);
    this.heartbeatTimer = null;
    this.nextHeartbeat = null;
    const min = this.settings.heartbeatMin;
    if (min > 0 && this.project.running) {
      this.nextHeartbeat = Date.now() + min * 60_000;
      this.heartbeatTimer = setTimeout(() => {
        this.heartbeat();
        this.scheduleHeartbeat();
      }, min * 60_000);
    }
    this.broadcastRuntime();
  }

  private heartbeat() {
    if (this.project.hold || this.planningActive) return;
    if (!this.settings.autopilot || !this.project.running) return;
    const m = this.agents.manager;
    // Only a manager the user started gets heartbeats; a heartbeat never launches an agent by itself.
    if (!m || m.state !== 'idle') return;
    this.fire('heartbeat', 'heartbeat');
    this.post({
      sender: 'system',
      recipient: 'manager',
      kind: 'system',
      text: `Heartbeat (every ${this.settings.heartbeatMin} min): check the state below and keep the work moving. If nothing needs you, reply with one short line.`,
    });
  }

  /** Full-auto: when both agents sit idle while the board has work, wake the manager instead of waiting for a heartbeat. */
  scheduleDrive(delay = 45_000) {
    if (this.driveTimer) clearTimeout(this.driveTimer);
    this.driveTimer = null;
    if (!this.settings.fullAuto || !this.settings.autopilot || !this.project.running || this.project.hold || this.planningActive) return;
    this.driveTimer = setTimeout(() => this.drive(), delay);
  }

  private drive() {
    this.driveTimer = null;
    const m = this.agents.manager;
    const d = this.agents.developer;
    const idle = (a?: AgentRuntime) => !a || a.state === 'idle';
    if (!idle(m) || !idle(d) || !idle(this.agents.auditor) || this.verifying.size) return this.scheduleDrive();
    if (db.messages.pending(this.project.id, 'manager').some((x) => x.wake) || db.messages.pending(this.project.id, 'developer').some((m) => m.wake)) return;
    const all = db.tasks.list(this.project.id);
    const open = all.filter((t) => ['todo', 'in_progress', 'review'].includes(t.status));
    if (!open.length) {
      // Nothing actionable on the board, but work is parked in backlog: someone has to look at it.
      const backlog = all.filter((t) => t.status === 'backlog');
      if (!backlog.length || this.driveStreak >= 3) return;
      const ph = phaseStatus(all);
      this.driveStreak++;
      const where = ph.next ? `phase ${ph.next.phase} (${ph.next.backlog} tasks in backlog)` : `${backlog.length} backlog task(s)`;
      this.event('drive', `full-auto: nothing actionable; ${where} waiting`);
      this.post({
        sender: 'system',
        recipient: 'manager',
        kind: 'system',
        text:
          `Full-auto: no task is in todo, in progress or review${ph.current ? ` (${ph.current.phase}: ${ph.current.done}/${ph.current.total} done, ${ph.current.blocked} blocked)` : ''}, but ${where} is waiting. ` +
          (this.phaseAuto()
            ? 'Review what the current phase left blocked, then promote the next tasks from backlog to todo in dependency order (a few at a time) and dispatch the first.'
            : 'Do not start the next phase on your own: call request_user with a short summary (what is done, what stays blocked and why) and ask whether to start it. Meanwhile do any unblocked work of the current phase.'),
      });
      return;
    }
    if (this.driveStreak >= 3) {
      this.event('drive', 'full-auto: three nudges changed nothing; asking the user');
      if (!db.attention.open(this.project.id).length) this.raiseStall(this.lastWords.manager, open.length);
      return;
    }
    this.driveStreak++;
    this.event('drive', `full-auto: both agents idle with ${open.length} open task(s); nudging the manager`);
    this.post({
      sender: 'system',
      recipient: 'manager',
      kind: 'system',
      text:
        'Full-auto: both agents are idle and the board still has open work. Review anything in review, then dispatch the next task. ' +
        'If everything left is blocked or needs the user, mark it blocked with a comment and say so in one line.',
    });
  }

  /** Full-auto means nobody is there to ask: the next phase starts by itself. "Ask first" applies only without it. */
  private phaseAuto() {
    return this.settings.fullAuto || this.settings.phaseAdvance === 'auto';
  }

  /** Short state summary for wake-ups and the project_status tool. */
  snapshot(forRole: Role = 'manager'): string {
    const tasks = db.tasks.list(this.project.id);
    const by = (s: TaskStatus) => tasks.filter((t) => t.status === s);
    const line = (t: Task) => `#${t.id} ${t.title}`;
    const agentLine = (r: Role) => {
      const a = this.agents[r];
      return `${NAME[r]}: ${a ? a.state : 'stopped'}${a?.detail ? ` (${a.detail})` : ''}${this.lastActivity[r] ? `, last activity ${ago(this.lastActivity[r])} ago` : ''}${a?.context?.percent != null ? `, context ${a.context.percent}%` : ''}`;
    };
    const mine = db.messages.pending(this.project.id, forRole);
    const theirs = db.messages.pending(this.project.id, other(forRole));
    const running = db.subagents.list(this.project.id, 50).filter((s) => s.status === 'running');
    const h = this.project.hold;
    const parts = [
      `Project: ${h ? `paused (${h.state === 'pausing' ? 'agents finishing their step' : 'stopped'}); the user resumes it` : this.project.running ? 'RUNNING (not paused)' : 'stopped'}`,
      agentLine('manager'),
      agentLine('developer'),
      `Board: ${tasks.length ? (['backlog', 'todo', 'in_progress', 'review', 'blocked', 'done'] as TaskStatus[]).map((s) => `${s} ${by(s).length}`).join(', ') : 'empty'}`,
    ];
    const ph = phaseStatus(tasks);
    if (ph.current)
      parts.push(
        `Phases: current ${ph.current.phase} ${ph.current.done}/${ph.current.total} done (${ph.current.active} active, ${ph.current.blocked} blocked, ${ph.current.backlog} in backlog)` +
          (ph.next ? `; next ${ph.next.phase}: ${ph.next.backlog} tasks waiting in backlog` : '') +
          `; phase advance: ${this.phaseAuto() ? 'automatic' : 'ask the user first'}`,
      );
    if (this.settings.wipLimit > 0) parts.push(`WIP limit: ${this.settings.wipLimit} task(s) in progress at a time`);
    if (by('in_progress').length) parts.push(`In progress: ${by('in_progress').map(line).join('; ')}`);
    if (by('review').length) parts.push(`In review: ${by('review').map(line).join('; ')}`);
    if (by('blocked').length) parts.push(`Blocked: ${by('blocked').map(line).join('; ')}`);
    const asks = forRole === 'manager' ? db.attention.open(this.project.id) : [];
    if (asks.length) parts.push(`Waiting for the user (their list, answers come as messages): ${asks.map((a) => `#${a.id} ${clip(a.need, 100)}`).join('; ')}`);
    if (mine.length) parts.push(`Messages waiting for you: ${mine.length} (read them with the messages tool)`);
    if (theirs.length) parts.push(`Messages waiting for the ${other(forRole)}: ${theirs.length}`);
    const left = leftBehind(this.project.id);
    if (left.length)
      parts.push(
        `Left behind by agents (outlived what started them; stop what is done with stop_process): ${left
          .slice(0, 6)
          .map((l) => `pid ${l.pid} ${l.kind} from the ${l.role}, ${l.procs} proc, ${l.memMb} MB${l.ports.length ? ` :${l.ports.join(',:')}` : ''}`)
          .join('; ')}${left.length > 6 ? `; +${left.length - 6} more (processes tool)` : ''}`,
      );
    if (running.length) parts.push(`Running subagents: ${running.map((s) => `${s.role}'s ${s.agentType} "${clip(s.description || s.prompt, 60)}"`).join('; ')}`);
    parts.push(
      `Mode: autopilot ${this.settings.autopilot ? 'on' : 'off'}${this.settings.fullAuto ? ', FULL-AUTO (user away)' : ''}, heartbeat ${this.settings.heartbeatMin ? `${this.settings.heartbeatMin} min` : 'off'}`,
    );
    return `State:\n- ${parts.join('\n- ')}`;
  }

  // ======================= actions used by MCP tools and the UI =======================

  dispatch(instructions: string, taskId: number | null, by: Party) {
    if (by === 'manager' && this.planningActive) throw new Error('Planning mode: the user has not accepted the plan yet. Do not dispatch; finish the plan and call plan_ready.');
    if (taskId != null) {
      const t = db.tasks.get(taskId);
      if (!t || t.projectId !== this.project.id) throw new Error(`task #${taskId} not found`);
      // One thing at a time: a task left "in progress" while the developer moves on is how boards rot.
      const wip = this.settings.wipLimit;
      const others = db.tasks.list(this.project.id).filter((x) => x.status === 'in_progress' && x.id !== taskId);
      if (by === 'manager' && wip > 0 && others.length >= wip)
        throw new Error(
          `WIP limit ${wip}: ${others.map((x) => `#${x.id} "${x.title}"`).join(', ')} ${others.length > 1 ? 'are' : 'is'} still in progress. ` +
            `Finish it first (report + verification), or move it back to todo/blocked with a comment saying why, then dispatch #${taskId}.`,
        );
      if (t.status !== 'in_progress') this.setTaskStatus(t, 'in_progress', by);
      instructions = `Task #${t.id}: ${t.title}\n\n${instructions}\n\nWhen finished, call the selfdrive report tool with task_id=${t.id}.`;
    }
    this.driveStreak = 0;
    if (taskId != null) this.currentTask = taskId;
    if (by === 'manager') this.managerMoved = true;
    this.event('dispatch', `${by} → developer${taskId != null ? ` (task #${taskId})` : ''}: ${clip(instructions, 160)}`);
    // The checkpoint is the baseline every diff and observation is measured against. Queue the message (so it is
    // visible immediately) but do not hand it to the developer until the baseline is recorded: post() pumps, and
    // the agent's first edit would otherwise land while the checkpoint's git snapshot is still running.
    const msg = this.post({ sender: by, recipient: 'developer', kind: 'task', text: instructions, taskId }, taskId == null);
    if (taskId != null) void this.takeCheckpoint(taskId).finally(() => void this.pump('developer'));
    return this.describeDelivery(msg);
  }

  report(taskId: number | null, status: 'done' | 'partial' | 'blocked', summary: string) {
    this.devTurn.reported = true;
    if (status !== 'partial') this.currentTask = null;
    if (status !== 'partial' && this.linkIdx.developer > 0) this.returnAfterTurn.developer = true;
    let label = '';
    let ownTaskId: number | null = null;
    if (taskId != null) {
      const t = db.tasks.get(taskId);
      if (t && t.projectId === this.project.id) {
        ownTaskId = taskId;
        label = ` for #${t.id} "${t.title}"`;
        const next: TaskStatus = status === 'done' ? 'review' : status === 'blocked' ? 'blocked' : 'in_progress';
        if (t.status !== next) this.setTaskStatus(t, next, 'developer');
        db.tasks.comment(t.id, 'developer', `Report (${status}): ${summary}`);
        this.broadcastTask(t.id);
      }
    }
    this.event('report', `developer report${label}: ${status}`);
    this.fire('developer_report', summary);
    // The developer's turn end wakes the manager, so it sees the final state; the report itself rides along.
    const devIdle = this.agents.developer?.state === 'idle';
    this.post({ sender: 'developer', recipient: 'manager', kind: 'report', taskId: ownTaskId, wake: devIdle, steer: true, text: `Report${label}: ${status.toUpperCase()}\n${summary}` });
    if (ownTaskId != null && status === 'done') void this.verifyPipeline(ownTaskId, summary);
  }

  // ======================= verification =======================

  private async takeCheckpoint(taskId: number) {
    const cp = await checkpoint(this.project.path);
    this.toolLog.developer.length = 0; // the evidence trail starts with this task
    this.addEvidence(taskId, 'checkpoint', 'system', cp);
  }

  private addEvidence(taskId: number | null, kind: Parameters<typeof db.evidence.add>[1]['kind'], by: string, data: unknown) {
    const e = db.evidence.add(this.project.id, { taskId, kind, by, data });
    bus.send({ type: 'evidence', projectId: this.project.id, evidence: e });
    return e;
  }

  private setVerifying(taskId: number, step: string | null, audit = false) {
    if (step) this.verifying.set(taskId, step);
    else this.verifying.delete(taskId);
    if (step && audit) this.auditing.add(taskId);
    else this.auditing.delete(taskId);
    bus.send({ type: 'verifying', projectId: this.project.id, taskId, step });
    for (const r of ROLES) this.broadcastStatus(r);
  }

  /**
   * A "done" report is a claim. SelfDrive records what really happened, runs the project's own checks,
   * then hands everything to the auditor (or the manager) who must verify before the task can close.
   */
  /** Verifications reported while paused: they run commands in the project, so they wait for resume. */
  private deferredVerify: [number, string][] = [];

  private async verifyPipeline(taskId: number, claim: string) {
    const task = db.tasks.get(taskId);
    if (!task) return;
    if (this.project.hold) {
      this.deferredVerify.push([taskId, claim]);
      this.setVerifying(taskId, t('duraklatıldı — devam edince doğrulanacak'));
      return;
    }
    try {
      this.setVerifying(taskId, t('gözlem çıkarılıyor'));
      const cp = (db.evidence.latest(this.project.id, taskId, 'checkpoint')?.data ?? null) as Checkpoint | null;
      const since = cp?.ts ?? 0;
      const obs = await observe(this.project.path, cp, this.toolLog.developer.filter((x) => x.ts >= since), claim);
      this.addEvidence(taskId, 'observation', 'system', obs);
      this.event('verify', `#${taskId}: SelfDrive observation — ${obs.files.length} file(s), ${obs.commands.length} command(s), ${obs.flags.filter((f) => f.level === 'warn').length} warning(s)`);

      let checksText = '';
      const cmds = this.settings.doneChecks.filter((c) => c.trim());
      if (cmds.length) {
        const results = await runChecks(this.project.path, cmds, (i) => this.setVerifying(taskId, t('bitti kontrolü {i}/{n}: {cmd}', { i: i + 1, n: cmds.length, cmd: clip(cmds[i], 40) })));
        this.addEvidence(taskId, 'checks', 'system', results);
        this.event('verify', `#${taskId}: done checks ${results.filter((r) => r.ok).length}/${results.length} passed`);
        checksText = results.map((r) => `- ${r.ok ? 'PASS' : 'FAIL'} \`${r.cmd}\` (exit ${r.code ?? '?'}, ${Math.round(r.ms / 1000)}s)${r.ok ? '' : `\n  ${clip(r.output.slice(-800), 800).replace(/\n/g, '\n  ')}`}`).join('\n');
      }

      const criteria = criteriaOf(task.description);
      const obsText = [
        obs.git ? `Commits during the task: ${obs.commits.length ? obs.commits.join('; ') : 'none'}` : 'Not a git repository.',
        obs.git ? `Changed files (${obs.files.length}): ${obs.files.slice(0, 40).map((f) => `${f.status} ${f.path}`).join(', ') || 'none'}` : '',
        `Shell commands the developer ran (${obs.commands.length}): ${obs.commands.slice(-25).map((c) => `${c.ok === false ? '[FAILED] ' : ''}${clip(c.cmd, 120)}`).join(' | ') || 'none'}`,
        ...obs.flags.map((f) => `${f.level === 'warn' ? 'WARNING' : 'Note'}: ${f.text}`),
      ]
        .filter(Boolean)
        .join('\n');
      const brief =
        `Task #${task.id}: ${task.title}\n\n` +
        (criteria.length ? `Acceptance criteria:\n${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n\n` : `No checklist criteria; judge against the task description:\n${clip(task.description, 2000)}\n\n`) +
        `The developer's report (UNVERIFIED CLAIMS — check each one yourself):\n${clip(claim, 4000)}\n\n` +
        `What SelfDrive observed (facts):\n${obsText}` +
        (checksText ? `\n\nDefinition-of-done checks SelfDrive ran itself:\n${checksText}` : '');

      this.setVerifying(taskId, this.settings.auditor ? t('denetçi inceliyor') : t('yönetici doğrulamalı'), !!this.settings.auditor);
      if (this.settings.auditor) {
        this.post({
          sender: 'system',
          recipient: 'auditor',
          kind: 'request',
          taskId,
          text: `Audit request.\n\n${brief}\n\nVerify independently (read the diff, run the tests, try the feature). Then call verify_task with pass or fail, one entry per criterion, and the evidence you saw.`,
        });
        this.post({ sender: 'system', recipient: 'manager', kind: 'note', wake: false, steer: true, taskId, text: `#${taskId} was sent to the auditor with SelfDrive's observation. Wait for its verdict before closing the task.` });
      } else {
        this.post({
          sender: 'system',
          recipient: 'manager',
          kind: 'system',
          taskId,
          text: `Verification needed before #${taskId} can close. Do not trust the report: check it yourself, then call verify_task.\n\n${brief}`,
        });
      }
    } catch (err: any) {
      this.event('error', `verification of #${taskId} failed: ${err.message}`);
      this.setVerifying(taskId, null);
    }
  }

  verifyingList() {
    return [...this.verifying].map(([taskId, step]) => ({ taskId, step }));
  }

  /** Whether a task may be marked done: a passing verdict after its latest report, and passing done-checks. */
  closeBlocker(taskId: number): string | null {
    const verdict = db.evidence.latest(this.project.id, taskId, 'verdict');
    const obs = db.evidence.latest(this.project.id, taskId, 'observation');
    if (!verdict) return 'no verification yet: call verify_task first (with the evidence you checked)';
    if (obs && verdict.id < obs.id) return 'the latest report has not been verified yet: call verify_task';
    if ((verdict.data as any).verdict !== 'pass') return 'the latest verification failed';
    const checks = db.evidence.latest(this.project.id, taskId, 'checks');
    if (checks && obs && checks.id > obs.id && (checks.data as any[]).some((r) => !r.ok)) return 'definition-of-done checks failed';
    return null;
  }

  verifyTask(by: Role, taskId: number, verdict: 'pass' | 'fail' | 'needs_evidence', summary: string, criteria: { item: string; ok: boolean; note?: string }[]) {
    const t = db.tasks.get(taskId);
    if (!t || t.projectId !== this.project.id) throw new Error(`task #${taskId} not found`);
    this.addEvidence(taskId, 'verdict', by, { verdict, summary, criteria });
    this.setVerifying(taskId, null);
    const LABEL = { pass: 'ACCEPTED', fail: 'FIX REQUIRED', needs_evidence: 'EVIDENCE MISSING' } as const;
    this.event('verify', `#${taskId} ${LABEL[verdict]} (${by})`);
    db.tasks.comment(taskId, by, `Verification ${LABEL[verdict]}: ${summary}${criteria.length ? `\n${criteria.map((c) => `- [${c.ok ? 'x' : ' '}] ${c.item}${c.note ? ` — ${c.note}` : ''}`).join('\n')}` : ''}`);
    // the board's checklist shows what the verdict found, criterion by criterion
    const ticked = tickCriteria(t.description, criteria, verdict === 'pass');
    if (ticked !== t.description) db.tasks.update(taskId, { description: ticked }, by);
    const blocker = verdict === 'pass' ? this.closeBlocker(taskId) : 'failed';
    if (verdict === 'pass' && !blocker) {
      if (t.status !== 'done') this.setTaskStatus(t, 'done', by);
    } else if (t.status === 'review' || t.status === 'done') this.setTaskStatus(t, 'in_progress', by);
    this.broadcastTask(taskId);
    if (by === 'auditor')
      this.post({
        sender: 'auditor',
        recipient: 'manager',
        kind: 'report',
        taskId,
        text:
          (verdict === 'pass'
            ? `Audit ACCEPTED #${taskId} "${t.title}"${blocker ? ` (but it cannot close yet: ${blocker})` : ' — task moved to done'}.\n${summary}`
            : verdict === 'needs_evidence'
              ? `Audit: EVIDENCE MISSING for #${taskId} "${t.title}". The work may be right but is not proven. Dispatch it again asking for exactly this evidence:\n${summary}`
              : `Audit: FIX REQUIRED for #${taskId} "${t.title}". Dispatch it again with these findings:\n${summary}${criteria.filter((c) => !c.ok).length ? `\nFailing criteria:\n${criteria.filter((c) => !c.ok).map((c) => `- ${c.item}${c.note ? `: ${c.note}` : ''}`).join('\n')}` : ''}`) + (verdict === 'pass' ? '' : this.reworkNote(taskId)),
      });
    return verdict === 'pass'
      ? blocker
        ? `Recorded, but #${taskId} cannot close yet: ${blocker}.`
        : `Recorded. #${taskId} is done.`
      : `Recorded (${LABEL[verdict]}). #${taskId} goes back to in_progress${by === 'manager' ? '; dispatch it again with exactly what to fix or prove.' : '; the manager will re-dispatch it.'}`;
  }

  /** After repeated rejections the task itself is the problem, not the attempt. */
  private reworkNote(taskId: number) {
    const n = reworkCount(db.evidence.forTask(this.project.id, taskId).filter((e) => e.kind === 'verdict').map((e) => e.data));
    if (n < 3) return n === 2 ? `\n(This task has come back twice; if it fails again it must be split.)` : '';
    this.event('task', `#${taskId} came back ${n} times`);
    return `\nThis task has now come back ${n} times. Do NOT dispatch it again as it is: split it into smaller tasks with precise, checkable criteria (kanban_create, then move this one to blocked with a comment linking them), or ask the user (request_user) if the goal itself is unclear.`;
  }

  /** The user dragged a task to done in the UI: allowed, but written down as unverified. */
  userOverrideDone(taskId: number) {
    const blocker = this.closeBlocker(taskId);
    if (blocker) this.addEvidence(taskId, 'override', 'user', { reason: blocker });
  }

  sendMessage(from: Role, to: Role, kind: 'note' | 'question' | 'answer' | 'request', text: string, taskId: number | null) {
    if (from === 'manager' && to === 'developer' && kind === 'answer') this.pendingQuestion = null;
    if (from === 'developer' && kind === 'question') {
      this.pendingQuestion = text;
      this.devTurn.asked = true;
      this.fire('developer_question', text);
    }
    this.event(kind === 'question' ? 'question' : kind === 'answer' ? 'answer' : 'btw', `${from} → ${to} ${kind}: ${clip(text, 160)}`);
    const msg = this.post({
      sender: from,
      recipient: to,
      kind,
      text,
      taskId,
      // Notes never start a turn on their own: they reach a busy agent at once and an idle one with its next turn.
      // Every kind goes into a running turn: a request means "now", and holding it until the turn ends left it
      // waiting for as long as the recipient's longest command.
      wake: kind !== 'note',
      steer: true,
    });
    return this.describeDelivery(msg);
  }

  setTaskStatus(t: Task, status: TaskStatus, by: Party) {
    db.tasks.update(t.id, { status }, by);
    if (status === 'done' && t.status !== 'done')
      // The caller may have just renamed or re-described the task (the task form, kanban_update): the closure
      // point must carry what the task is now, not the snapshot the caller loaded before its own update.
      void recordClosure(this.project.id, this.project.path, db.tasks.get(t.id) ?? t, by);
    this.driveStreak = 0;
    this.event('task', `#${t.id} ${t.title}: ${t.status} → ${status} (${by})`);
    this.fire('task_status', `#${t.id} ${t.title}: ${t.status} -> ${status}`);
    if (by === 'user')
      this.post({ sender: 'user', recipient: 'manager', kind: 'note', wake: false, taskId: t.id, text: `I moved task #${t.id} "${t.title}" from ${t.status} to ${status}.` });
    this.broadcastTask(t.id);
  }

  taskEvent(text: string, taskId?: number) {
    this.event('task', text);
    this.driveStreak = 0;
    if (taskId != null) this.broadcastTask(taskId);
    else this.broadcastTasks();
  }

  // ======================= asking the user =======================

  /** An agent needs the user: open an alert in the UI. Its answer comes back to that agent as a message. */
  requestUser(role: Role, reason: string, need: string, options: string[], auto = false, action: AttentionAction | null = null) {
    const open = db.attention.open(this.project.id);
    // The manager's own questions are a list the user works through: they stay until answered or withdrawn,
    // up to a ceiling so a looping manager cannot bury the user.
    if (!auto && !action && open.filter((a) => !a.auto && !a.action).length >= MAX_USER_ASKS)
      throw new Error(
        `The user already has ${MAX_USER_ASKS} open questions from you. Wait for their answers, or withdraw one that is no longer needed (withdraw_user_request), before adding another.`,
      );
    // SelfDrive's own alerts (watchdog, stall, fuse, approvals): a newer one about the same agent replaces an older
    // plain SelfDrive alert. Approval requests with an action stay until the user decides.
    for (const old of auto || action ? open.filter((a) => a.role === role && a.auto && !a.action) : []) {
      const r = db.attention.resolve(old.id, 'dismissed', null);
      if (r) bus.send({ type: 'attention', projectId: this.project.id, attention: r });
    }
    if (role === 'manager') this.managerMoved = true;
    const a = db.attention.add(this.project.id, { role, reason, need, options, auto, action });
    this.event('attention', `${role} needs you: ${clip(need, 140)}`);
    bus.send({ type: 'attention', projectId: this.project.id, attention: a });
    this.broadcastStatus(role);
    return a;
  }

  async answerAttention(id: number, answer: string | null, approve?: boolean) {
    const a = db.attention.get(id);
    if (!a || a.projectId !== this.project.id || a.status !== 'open') throw new Error('alert not found');
    if (a.action?.type === 'skills' && approve !== undefined) return this.decideSkills(a, approve, answer);
    if (a.action?.type === 'fuse') return this.decideFuse(a, answer);
    const r = db.attention.resolve(id, answer ? 'answered' : 'dismissed', answer);
    bus.send({ type: 'attention', projectId: this.project.id, attention: r! });
    this.broadcastStatus(a.role);
    if (answer) {
      this.autoWakes = 0;
      this.driveStreak = 0;
      this.post({ sender: 'user', recipient: a.role, kind: 'user', text: answerText(a, answer), steer: true });
    }
  }

  /** The manager takes back a question from the user's list (decided meanwhile, or no longer relevant). */
  withdrawUserRequest(id: number, reason: string) {
    const a = db.attention.get(id);
    if (!a || a.projectId !== this.project.id || a.status !== 'open' || a.auto || a.action) throw new Error(`no open question #${id} of yours on the user's list`);
    const r = db.attention.resolve(id, 'dismissed', null);
    bus.send({ type: 'attention', projectId: this.project.id, attention: r! });
    this.event('attention', `manager withdrew question #${id}: ${clip(reason, 140)}`);
    this.broadcastStatus(a.role);
    return `Question #${id} is off the user's list.`;
  }

  /** The user's answer to a tripped fuse: "continue" (reset), "unlimited" (fuse off), or anything else (stay off). */
  private async decideFuse(a: Attention, answer: string | null) {
    const r = db.attention.resolve(a.id, answer ? 'answered' : 'dismissed', answer);
    bus.send({ type: 'attention', projectId: this.project.id, attention: r! });
    if (answer === 'continue' || answer === 'unlimited') {
      this.autoWakes = 0;
      this.driveStreak = 0;
      await this.updateSettings({ ...this.settings, autopilot: true, ...(answer === 'unlimited' ? { maxAutoWakes: 0 } : {}) });
      bus.send({ type: 'projects', projects: db.projects.list() });
      this.event('fuse', answer === 'unlimited' ? 'user removed the fuse; autopilot back on' : 'user reset the fuse; autopilot back on');
      void this.pump('manager');
      this.scheduleDrive(5_000);
    } else this.event('fuse', 'user kept autopilot off');
    this.broadcastStatus('manager');
  }

  /** The manager asks the user to switch skills on/off; nothing changes until the user approves. */
  proposeSkills(enable: { id: string; reason: string }[], disable: { id: string; reason: string }[]) {
    const known = new Map(skillCatalog().map((s) => [s.id, s]));
    for (const x of [...enable, ...disable]) if (!known.has(x.id)) throw new Error(`unknown skill "${x.id}" (see skills_list with all=true)`);
    const on = new Set(this.settings.skills);
    enable = enable.filter((x) => !on.has(x.id));
    disable = disable.filter((x) => on.has(x.id));
    if (!enable.length && !disable.length) return 'Nothing to change: those skills are already in that state.';
    const line = (x: { id: string; reason: string }) => `- ${known.get(x.id)!.title}: ${x.reason}`;
    const a = this.requestUser(
      'manager',
      [enable.length ? t('Açılsın:\n{list}', { list: enable.map(line).join('\n') }) : '', disable.length ? t('Kapatılsın:\n{list}', { list: disable.map(line).join('\n') }) : ''].filter(Boolean).join('\n\n'),
      t('Yönetici bu skill değişikliği için onayını istiyor.'),
      [],
      false,
      { type: 'skills', enable, disable },
    );
    return `Proposal #${a.id} is on the user's screen. Nothing changes until they approve; you will get a message with the decision. Carry on meanwhile.`;
  }

  private async decideSkills(a: Attention, approve: boolean, note: string | null) {
    if (a.action?.type !== 'skills') return;
    const act = a.action;
    const r = db.attention.resolve(a.id, 'answered', approve ? `approved${note ? `: ${note}` : ''}` : `rejected${note ? `: ${note}` : ''}`);
    bus.send({ type: 'attention', projectId: this.project.id, attention: r! });
    this.broadcastStatus(a.role);
    const names = (xs: { id: string }[]) => xs.map((x) => x.id).join(', ');
    if (approve) {
      const next = [...new Set([...this.settings.skills.filter((s) => !act.disable.some((d) => d.id === s)), ...act.enable.map((e) => e.id)])];
      this.event('skills', `user approved skills: ${act.enable.length ? `+${names(act.enable)}` : ''}${act.disable.length ? ` -${names(act.disable)}` : ''}`);
      await this.updateSettings({ ...this.settings, skills: next });
      bus.send({ type: 'projects', projects: db.projects.list() });
    } else this.event('skills', 'user rejected the skill proposal');
    this.post({
      sender: 'user',
      recipient: 'manager',
      kind: 'answer',
      wake: false,
      steer: true,
      text: approve
        ? `I approved your skill proposal.${act.enable.length ? ` Enabled: ${names(act.enable)}.` : ''}${act.disable.length ? ` Disabled: ${names(act.disable)}.` : ''} Agents pick them up after their current turn.${note ? ` Note: ${note}` : ''}`
        : `I rejected your skill proposal; nothing changed.${note ? ` Note: ${note}` : ''}`,
    });
  }

  /**
   * The manager may not simply go quiet while the board has work and nothing is moving.
   * If it ends a turn without dispatching or asking the user, SelfDrive raises the alert for it.
   */
  private checkManagerStall(lastMessage: string | null) {
    if (this.project.hold) return;
    if (this.planningActive) {
      // In planning the manager must end with plan_stacks / plan_ready; nudge it (a few times), the wizard shows the rest.
      const st = this.project.planning!.stage;
      if ((st === 'stacks' || st === 'planning') && this.planNudges < 3) {
        this.planNudges++;
        this.post({ sender: 'system', recipient: 'manager', kind: 'system', text: NUDGE_MESSAGE });
      }
      return;
    }
    if (this.managerMoved || this.managerTurnByUser || !this.settings.autopilot || this.verifying.size) return;
    const dev = this.agents.developer;
    if (dev && dev.state !== 'idle') return; // developer still working: the manager is rightly waiting for its report
    if (db.messages.pending(this.project.id, 'developer').some((m) => m.wake) || db.messages.pending(this.project.id, 'manager').some((m) => m.wake)) return;
    if (db.attention.open(this.project.id).length) return;
    const open = db.tasks.list(this.project.id).filter((t) => ['todo', 'in_progress', 'review'].includes(t.status));
    if (!open.length) return;
    if (this.settings.fullAuto && this.driveStreak < 3) return; // full-auto nudges first; the alert comes if nudging fails
    this.raiseStall(lastMessage, open.length);
  }

  private raiseStall(lastMessage: string | null, openCount: number) {
    this.requestUser(
      'manager',
      lastMessage?.trim()
        ? t('Yönetici {n} açık iş varken görev göndermeden durdu. Son sözü:\n\n{last}', { n: openCount, last: clip(lastMessage, 1500) })
        : t('Yönetici {n} açık iş varken görev göndermeden ve sebep belirtmeden durdu.', { n: openCount }),
      t('Nasıl devam etsin?'),
      [t('Engeli bekleme, bağımsız görevlere geç'), t('Sebebi ve senden ne istediğini açıkça yaz'), t('Şimdilik bekle')],
      true,
    );
  }

  // ======================= subagents =======================

  private onSubagent(role: Role, ev: SubagentEvent) {
    const pid = this.project.id;
    if (ev.kind === 'spawn') {
      this.spawnQueue[role].push({ description: ev.description, prompt: ev.prompt, agentType: ev.agentType });
      return;
    }
    const id = `${role}-${ev.agentId}`;
    const cur = db.subagents.get(id);
    let s: Subagent;
    if (ev.kind === 'start') {
      const i = this.spawnQueue[role].findIndex((q) => q.agentType === ev.agentType);
      const spec = i >= 0 ? this.spawnQueue[role].splice(i, 1)[0] : this.spawnQueue[role].shift();
      s = {
        id,
        projectId: pid,
        role,
        agentType: ev.agentType,
        description: spec?.description ?? '',
        prompt: spec?.prompt ?? ev.prompt ?? '',
        status: 'running',
        startedAt: Date.now(),
        endedAt: null,
        lastMessage: null,
        toolCalls: 0,
        lastTool: null,
        transcriptPath: ev.transcriptPath ?? null,
        threadId: ev.threadId ?? null,
      };
      this.event('subagent', `${role} spawned ${s.agentType}: ${clip(s.description || s.prompt, 120)}`);
      this.post({
        sender: 'system',
        recipient: other(role),
        kind: 'note',
        wake: false,
        steer: true,
        text: `The ${role} spawned a subagent (${s.agentType}, id ${id}): ${clip(s.description || s.prompt, 400)}`,
      });
    } else if (ev.kind === 'tool') {
      if (!cur) return;
      s = { ...cur, toolCalls: cur.toolCalls + 1, lastTool: ev.tool };
    } else {
      if (!cur) return;
      s = {
        ...cur,
        status: ev.failed ? 'failed' : 'done',
        endedAt: Date.now(),
        lastMessage: ev.lastMessage ?? cur.lastMessage,
        transcriptPath: ev.transcriptPath ?? cur.transcriptPath,
      };
      this.event('subagent', `${role}'s ${s.agentType} ${s.status} after ${ago(s.startedAt)}`);
      this.post({
        sender: 'system',
        recipient: other(role),
        kind: 'note',
        wake: false,
        steer: true,
        text: `The ${role}'s subagent ${id} (${s.agentType}) ${s.status === 'done' ? 'finished' : 'stopped'} after ${ago(s.startedAt)}.${s.lastMessage ? ` Result: ${clip(s.lastMessage, 800)}` : ''}`,
      });
    }
    db.subagents.upsert(s);
    bus.send({ type: 'subagent', projectId: pid, subagent: s });
  }

  /** A subagent's work as chat items: Claude from its transcript file, Codex from its thread. */
  async subagentTranscript(id: string): Promise<ChatItem[]> {
    const s = db.subagents.get(id);
    if (!s || s.projectId !== this.project.id) throw new Error(`subagent ${id} not found`);
    if (s.threadId) {
      const thread = await this.agents[s.role]?.readThread(s.threadId);
      const items: ChatItem[] = [];
      for (const turn of thread?.turns ?? [])
        for (const it of turn.items ?? []) {
          if (it.type === 'agentMessage') items.push(chatItem(s.role, 'agent', it.text ?? '', { id: it.id }));
          else if (it.type === 'userMessage')
            items.push(chatItem(s.role, 'user', (it.content ?? []).map((c: any) => c.text ?? '').join('\n'), { id: it.id, from: s.role }));
          else if (it.type === 'commandExecution')
            items.push(chatItem(s.role, 'command', clip(it.aggregatedOutput, 3000), { id: it.id, title: it.command, status: it.exitCode === 0 ? 'ok' : `exit ${it.exitCode}` }));
        }
      if (!items.length && s.prompt) items.push(chatItem(s.role, 'user', s.prompt, { from: s.role }));
      return items;
    }
    const path = s.transcriptPath ?? findClaudeSubagentTranscript(s.id.slice(s.role.length + 1));
    if (!path) return s.prompt ? [chatItem(s.role, 'user', s.prompt, { from: s.role })] : [];
    if (path.includes('/.codex/sessions/')) return parseCodexRollout(path, s.role);
    return parseClaudeTranscript(path, s.role);
  }

  // ======================= triggers =======================

  private fire(event: TriggerEvent, text: string) {
    if (!this.settings.autopilot) return;
    for (const tr of db.triggers.list(this.project.id)) {
      if (!tr.enabled || tr.event !== event) continue;
      if (tr.match) {
        try {
          if (!new RegExp(tr.match, 'i').test(text)) continue;
        } catch {
          continue;
        }
      }
      this.event('trigger', `trigger #${tr.id} (${event}) → ${tr.target}`);
      this.post({
        sender: 'system',
        recipient: tr.target,
        kind: 'system',
        text: `Trigger #${tr.id} (${event}): ${tr.message}${text && event !== 'heartbeat' ? `\nContext: ${clip(text, 600)}` : ''}`,
      });
    }
  }

  // ======================= broadcast helpers =======================

  private onAnyStatus() {
    statusListeners.forEach((l) => l());
    this.checkHold();
  }

  isActive() {
    return ROLES.some((r) => {
      const a = this.agents[r];
      return a && a.state !== 'stopped' && a.state !== 'error';
    });
  }

  /** The manager shares files with the user (share_file): they show in its chat like any of its messages. */
  shareFiles(text: string) {
    this.recordChat(chatItem('manager', 'agent', text, { id: `share-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` }));
  }

  private recordChat(item: ChatItem) {
    db.chat.upsert(this.project.id, item);
    bus.send({ type: 'chat', projectId: this.project.id, item });
  }

  event(type: string, text: string) {
    bus.send({ type: 'event', projectId: this.project.id, event: db.events.add(this.project.id, type, text) });
  }

  /** Plain-language "what is it doing / waiting for" line for the UI. */
  activity(role: Role): string {
    const a = this.agents[role];
    const pending = db.messages.pending(this.project.id, role);
    const since = this.lastActivity[role] ? ` · ${ago(this.lastActivity[role])}` : '';
    // Verifications handed to the auditor (step "denetçi inceliyor"): it must always say whether it is on them.
    const h = this.project.hold;
    if (h && a) {
      const busy = a.state === 'working' || a.state === 'starting';
      if (h.state === 'pausing' && busy) return `${t('duraklatılıyor — elindeki işi güvenli bir noktaya getiriyor')}${a.tool ? ` · ${a.tool.name}` : ''}`;
      if (!busy) return h.interrupted.includes(role) ? t('duraklatıldı — devam edince kaldığı yerden sürdürecek') : t('duraklatıldı');
    }
    const audits = role === 'auditor' ? [...this.verifying.keys()].filter((id) => this.auditing.has(id)).map((id) => `#${id}`) : [];
    // A stopped agent says nothing: its dot already shows it. Only pending mail (or waiting audits) is worth a line.
    if (!a) {
      if (audits.length) return t('KAPALI — {tasks} doğrulaması onu bekliyor (Başlat ile devam eder)', { tasks: audits.join(', ') });
      return pending.length ? t('başlatılınca {n} mesaj teslim edilecek', { n: pending.length }) : '';
    }
    const approval = [...a.approvals.values()][0];
    if (approval) return t('onayını bekliyor: {title}', { title: approval.title });
    const ask = db.attention.open(this.project.id).find((x) => x.role === role);
    if (role === 'manager' && this.verifying.size && a.state === 'idle')
      return t('doğrulama sürüyor: {list}', { list: [...this.verifying].map(([id, step]) => `#${id} ${step}`).join(', ') });
    if (ask && a.state !== 'working') return t('seni bekliyor: {need}', { need: clip(ask.need, 140) });
    if (this.pendingRestart[role] && a.state !== 'idle') return t('çalışıyor; tur bitince yeni ayarlarla yeniden başlayacak');
    if (a.state === 'starting') return t('açılıyor…');
    if (a.state === 'error') return t('hata: {error}', { error: a.detail ?? t('süreç kapandı') });
    const task = db.tasks.list(this.project.id).find((t) => t.status === 'in_progress' && t.id === this.currentTask);
    const runningSubs = db.subagents.list(this.project.id, 50).filter((s) => s.role === role && s.status === 'running').length;
    if (a.state === 'working') {
      const what =
        role === 'developer' && task
          ? t('#{id} {title} üzerinde çalışıyor', { id: task.id, title: task.title })
          : audits.length
            ? t('{tasks} denetleniyor', { tasks: audits.join(', ') })
            : t('çalışıyor');
      // no times here: this text is sent once and would freeze ("0s"); the UI shows a running clock from tool.since
      const tool = a.tool ? ` · ${a.tool.name}${a.tool.detail ? `: ${clip(a.tool.detail, 70)}` : ''}` : '';
      return `${what}${tool}${runningSubs ? ` · ${runningSubs} subagent` : ''}${a.detail ? ` · ${a.detail}` : ''}`;
    }
    // idle
    if (audits.length) return `${pending.length ? t('{tasks} doğrulaması sırada — mesaj teslim edilecek', { tasks: audits.join(', ') }) : t('{tasks} doğrulaması sırada — tur başlaması bekleniyor', { tasks: audits.join(', ') })}${since}`;
    if (pending.some((m) => m.wake) && role === 'manager' && !this.settings.autopilot)
      return t('otopilot kapalı — {n} mesaj seni bekliyor (Uyandır ile teslim et)', { n: pending.length });
    if (pending.length) return t('boşta — {n} not sonraki turda iletilecek', { n: pending.length });
    const said = this.lastWords[role] ? ` · ${t('son söz: {text}', { text: clip(this.lastWords[role], 160) })}` : '';
    if (role === 'developer') {
      if (this.pendingQuestion) return t('yöneticinin cevabını bekliyor: {question}', { question: clip(this.pendingQuestion, 80) });
      return `${t('boşta — yöneticiden görev bekliyor')}${since}${said}`;
    }
    const devQ = this.pendingQuestion ? ` · ${t('yazılımcının sorusu cevap bekliyor')}` : '';
    const hb = this.nextHeartbeat && this.settings.autopilot ? ` · ${t('heartbeat {n} dk sonra', { n: Math.max(0, Math.round((this.nextHeartbeat - Date.now()) / 60000)) })}` : '';
    return `${t('boşta')}${since}${hb}${devQ}${said}`;
  }

  status(role: Role): AgentStatus {
    const a = this.agents[role];
    const cfg = this.effective(role);
    const queue = db.messages.pending(this.project.id, role).length;
    const link = { index: this.linkIdx[role], total: this.chain(role).length, reason: this.linkReason[role] };
    const r = this.retryState[role];
    const retry = r ? { n: r.n, max: RETRY_DELAYS.length, at: r.at } : null;
    if (a) return { ...a.status(queue), activity: this.activity(role), link, retry };
    return {
      role,
      state: 'stopped',
      adapter: cfg.adapter,
      model: cfg.model,
      transport: '-',
      detail: null,
      context: null,
      sessionId: db.sessions.get(this.project.id, role, cfg.adapter)?.sessionId ?? null,
      queue,
      approvals: [],
      pendingRestart: false,
      activity: this.activity(role),
      tool: null,
      link,
      retry,
    };
  }

  // ======================= shared project (server/shared.ts) =======================

  /** Linked or unlinked on another machine: guard hook, and the agents get the new rules (system prompt). */
  onLinksChanged() {
    const hook = shared.syncHook(this.project);
    const ls = shared.links(this.project.id);
    this.event(
      'shared',
      ls.length
        ? `shared with ${ls.map((l) => `${l.peerName} (${l.main === 'here' ? 'main here' : 'main there'})`).join(', ')}; pre-push guard: ${hook}`
        : `no longer shared; pre-push guard: ${hook}`,
    );
    if (hook === 'foreign') this.event('notice', 'shared project: .git/hooks/pre-push already exists and is not SelfDrive\'s; main is not guarded by a hook here');
    for (const role of ROLES) {
      const a = this.agents[role];
      if (!a) continue;
      if (a.state === 'working') this.pendingRestart[role] = true;
      else void this.restartAgent(role).catch((e) => this.event('error', `${role}: ${e.message}`));
    }
    bus.send({ type: 'shared', projectId: this.project.id });
  }

  /** A message from the other machine of a shared project, addressed to one of our agents. */
  deliverMail(t: mail.Thread, it: mail.Item) {
    if (!it.toRole || (it.toRole === 'auditor' && !this.settings.auditor)) return;
    const head = `[Shared project · from ${it.fromName} · ${it.fromRole} · thread ${t.id.slice(0, 8)} "${t.subject}"${it.kind === 'request' ? ' · REQUEST: answer it' : ''}]`;
    const tail =
      it.kind === 'event'
        ? ''
        : `\n\n(Reply with shared_mail_send(thread_id="${t.id}", kind="reply", to_role="${it.fromRole === 'user' || it.fromRole === 'system' ? 'manager' : it.fromRole}"); close it with shared_mail_close when the subject is done.)`;
    this.post({ sender: 'system', recipient: it.toRole, kind: it.kind === 'request' ? 'request' : 'note', text: `${head}\n${it.text}${tail}`, wake: it.kind !== 'event' });
    this.event('mail', `${it.fromName}/${it.fromRole} → ${it.toRole}: ${clip(it.text, 140)}`);
  }

  /** Branch changes on the shared remote. */
  onBranchEvents(ev: shared.BranchEvent[]) {
    const main = shared.isMain(this.project.id);
    const lines: string[] = [];
    let wake = false;
    for (const e of ev) {
      const who = e.branch.split('/')[1] ?? '?';
      const label = sdBranchLabel(e.branch);
      const line =
        e.type === 'new'
          ? `new branch ${label} from ${who}: "${e.s.subject}" (${e.s.sha.slice(0, 8)})`
          : e.type === 'commits'
            ? `${label}: ${e.count} new commit(s), last "${e.s.subject}" (${e.s.sha.slice(0, 8)})`
            : e.type === 'merged'
              ? `${label} was merged into main (${e.s.sha.slice(0, 8)})`
              : `${label} was deleted`;
      this.event('shared', line);
      lines.push(`- ${line}`);
      if (main ? e.type === 'new' || e.type === 'commits' : e.type === 'merged') wake = true;
      // the branch's thread in the shared mailbox; a merge closes it and tells the other machine's manager
      const tr =
        e.type === 'new'
          ? t('Yeni dal: "{subject}" ({sha})', { subject: e.s.subject, sha: e.s.sha.slice(0, 8) })
          : e.type === 'commits'
            ? t('{n} yeni commit · son: "{subject}" ({sha})', { n: e.count, subject: e.s.subject, sha: e.s.sha.slice(0, 8) })
            : e.type === 'merged'
              ? t('main\'e birleştirildi ({sha})', { sha: e.s.sha.slice(0, 8) })
              : t('Dal silindi.');
      if (main && shared.links(this.project.id).length)
        void mail.branchEvent(this.project.id, e.branch, tr, e.type === 'merged', e.type === 'merged' ? 'manager' : null).catch((err) => this.event('error', `mail: ${err.message}`));
    }
    this.post({
      sender: 'system',
      recipient: 'manager',
      kind: 'note',
      text: `Shared project — changes on origin:\n${lines.join('\n')}${main ? '\nIf a branch is ready, have the auditor verify it before merging into main.' : ''}`,
      wake,
    });
    bus.send({ type: 'shared', projectId: this.project.id });
  }

  // ======================= fallback chain (server/fallback.ts) =======================

  private linkIdx: Record<Role, number> = { manager: 0, developer: 0, auditor: 0 };
  private linkReason: Record<Role, string | null> = { manager: null, developer: null, auditor: null };
  private retryState: Record<Role, { n: number; at: number; timer: NodeJS.Timeout } | null> = { manager: null, developer: null, auditor: null };
  /** This turn ended on a provider failure we handle (retry / next link / pause): the normal turn-end follow-ups are skipped. */
  private failedTurn: Record<Role, Failure | null> = { manager: null, developer: null, auditor: null };
  /** Go back to the primary once the current task is done. */
  private returnAfterTurn: Record<Role, boolean> = { manager: false, developer: false, auditor: false };

  /** Primary first, then the backups (at most five links). */
  chain(role: Role): AgentLink[] {
    const { fallbacks, ...primary } = this.settings.agents[role];
    return [primary, ...(fallbacks ?? [])].slice(0, MAX_LINKS);
  }
  /** The link that runs now. */
  effective(role: Role): AgentLink {
    const ch = this.chain(role);
    return ch[Math.min(this.linkIdx[role], ch.length - 1)];
  }

  private onFailure(role: Role, f: Failure) {
    const link = this.effective(role);
    const label = linkLabel(link);
    this.event('failure', `${role}: ${f.kind} (${f.code}) on ${label}: ${clip(f.text, 200)}`);
    if (f.kind === 'limit') {
      noteLimited(link, f.resetsAt);
      recordModelLimit(link);
    }
    if (f.kind === 'auth') noteLimited(link, Date.now() + 10 * 60_000);
    if (f.kind === 'task' && !f.badModel) return; // not the provider: the normal flow (manager hears about it) goes on
    if (this.project.hold?.reason === 'user') return; // the user's pause wins

    if (f.kind === 'transient') {
      const n = (this.retryState[role]?.n ?? 0) + 1;
      if (n <= RETRY_DELAYS.length) {
        this.failedTurn[role] = f;
        if (this.retryState[role]) clearTimeout(this.retryState[role]!.timer);
        const wait = RETRY_DELAYS[n - 1];
        const timer = setTimeout(() => {
          this.post({
            sender: 'system',
            recipient: role,
            kind: 'resume',
            text: `SelfDrive: your previous turn stopped on a temporary API error (${f.code}: ${clip(f.text, 160)}). Continue exactly where you left off; do not redo finished steps.`,
            wake: true,
          });
        }, wait);
        this.retryState[role] = { n, at: Date.now() + wait, timer };
        this.recordChat(chatItem(role, 'system', t('Geçici API hatası ({code}). {seconds} sn sonra yeniden denenecek ({n}/{max}).', { code: f.code, seconds: Math.round(wait / 1000), n, max: RETRY_DELAYS.length })));
        this.broadcastStatus(role);
        return;
      }
    }

    this.clearRetry(role);
    if (this.advance(role, f)) {
      this.failedTurn[role] = f;
      return;
    }
    // no link left
    if (f.kind === 'limit') {
      this.failedTurn[role] = f;
      this.onLimit(role, { provider: link.adapter, text: f.text, resetsAt: f.resetsAt });
      return;
    }
    this.recordChat(
      chatItem(
        role,
        'error',
        `${t('{kind} ({code}) ve deneyecek başka yedek yok.', { kind: kindLabel(f.kind), code: f.code })} ${f.kind === 'auth' ? t('Aracın girişini yenile (Bana düşenler → Giriş yap).') : t('Bir sonraki mesajda yeniden denenir.')}`,
      ),
    );
  }

  private clearRetry(role: Role) {
    const r = this.retryState[role];
    if (r) clearTimeout(r.timer);
    this.retryState[role] = null;
  }

  /** Move to the next usable link; false when there is none. */
  private advance(role: Role, f: Failure): boolean {
    const ch = this.chain(role);
    let i = this.linkIdx[role] + 1;
    while (i < ch.length && isLinkBlocked(ch[i])) i++;
    if (i >= ch.length) return false;
    const from = this.effective(role);
    this.linkIdx[role] = i;
    this.linkReason[role] = `${kindLabel(f.kind)} · ${linkLabel(from)}`;
    this.event('fallback', `${role}: ${linkLabel(from)} → ${linkLabel(ch[i])} (${f.kind}: ${clip(f.text, 120)})`);
    this.recordChat(chatItem(role, 'system', t('Yedek devrede ({i}/{n}): {from} → {to} — {kind}. Görev bitince ana ajana dönülür.', { i: i + 1, n: ch.length, from: linkLabel(from), to: linkLabel(ch[i]), kind: kindLabel(f.kind) })));
    void this.switchLink(role, from, ch[i], `the previous agent stopped: ${f.kind === 'transient' ? 'temporary API error' : f.kind === 'limit' ? 'usage limit' : f.kind === 'auth' ? 'login / permission error' : 'task error'} (${f.code}: ${clip(f.text, 160)})`);
    return true;
  }

  /** Back to the primary after the task, when it can work again. */
  private tryReturn(role: Role) {
    this.returnAfterTurn[role] = false;
    if (this.linkIdx[role] === 0) return;
    const primary = this.chain(role)[0];
    if (isLinkBlocked(primary)) {
      this.event('fallback', `${role}: staying on ${linkLabel(this.effective(role))}; ${linkLabel(primary)} is still limited`);
      return;
    }
    const from = this.effective(role);
    this.linkIdx[role] = 0;
    this.linkReason[role] = null;
    this.event('fallback', `${role}: back to ${linkLabel(primary)} after the task`);
    this.recordChat(chatItem(role, 'system', t('Ana ajana dönüldü: {from} → {to}.', { from: linkLabel(from), to: linkLabel(primary) })));
    void this.switchLink(role, from, primary, `the backup (${linkLabel(from)}) finished the task it took over; you are back on this role`, false);
  }

  private async switchLink(role: Role, from: AgentLink, to: AgentLink, why: string, wake = true) {
    this.broadcastStatus(role);
    try {
      await this.restartAgent(role);
    } catch (e: any) {
      this.event('error', `${role}: ${linkLabel(to)} could not start: ${e.message}`);
      return;
    }
    this.post({ sender: 'system', recipient: role, kind: 'resume', text: this.handoverNote(role, from, to, why), wake });
  }

  /** What the next agent needs to carry on: why, the task, where the last one was, what changed in git. */
  private handoverNote(role: Role, from: AgentLink, to: AgentLink, why: string) {
    const parts = [`SelfDrive hand-over (${role}): ${why}. Previous: ${linkLabel(from)}; now: ${linkLabel(to)}. Your role, instructions and tools are unchanged.`];
    const tasks = db.tasks.list(this.project.id);
    const cur = role === 'developer' && this.currentTask != null ? tasks.find((t) => t.id === this.currentTask) : null;
    if (cur) parts.push(`Current task #${cur.id} "${cur.title}":\n${clip(cur.description ?? '', 1800)}`);
    else {
      const doing = tasks.filter((t) => t.status === 'in_progress' || t.status === 'review').slice(0, 5);
      if (doing.length) parts.push(`Open on the board: ${doing.map((t) => `#${t.id} "${t.title}" (${t.status})`).join('; ')}`);
    }
    // what the failed turn was asked to do: the messages last handed to this role (not our own retries/hand-overs)
    const asked = db.messages
      .list(this.project.id, 120)
      .filter((m) => m.recipient === role && m.status === 'delivered' && m.kind !== 'resume')
      .slice(-3);
    if (asked.length)
      parts.push(
        `What this role was last asked (the interrupted turn may not have finished it):\n${asked
          .map((m) => `- from ${m.sender}${m.taskId ? ` (task #${m.taskId})` : ''}: ${clip(m.text, 700)}`)
          .join('\n')}`,
      );
    const lastAgent = db.chat
      .list(this.project.id, role, 60)
      .filter((c) => c.kind === 'agent')
      .at(-1);
    if (lastAgent) parts.push(`The previous agent's last message:\n${clip(lastAgent.text, 1200)}`);
    try {
      const st = execFileSync('git', ['-C', this.project.path, 'status', '--short'], { encoding: 'utf8', timeout: 5000 }).trim();
      const diff = execFileSync('git', ['-C', this.project.path, 'diff', '--stat'], { encoding: 'utf8', timeout: 5000 }).trim();
      if (st) parts.push(`Uncommitted changes (git status --short):\n${clip(st, 1200)}${diff ? `\n${clip(diff.split('\n').at(-1) ?? '', 200)}` : ''}`);
    } catch {}
    parts.push('Look at the current state (git diff, the task) before acting; do not redo finished steps. Carry on.');
    return parts.join('\n\n');
  }

  broadcastStatus(role: Role) {
    bus.send({ type: 'agent', projectId: this.project.id, status: this.status(role) });
  }

  /** The whole board: only when the client needs everything (a big board is megabytes). */
  broadcastTasks() {
    bus.send({ type: 'tasks', projectId: this.project.id, tasks: db.tasks.list(this.project.id) });
  }
  /** One task changed (or is gone): send just that. */
  broadcastTask(id: number) {
    const t = db.tasks.get(id);
    bus.send(t && t.projectId === this.project.id ? { type: 'task', projectId: this.project.id, task: t } : { type: 'task-removed', projectId: this.project.id, id });
  }

  broadcastTriggers() {
    bus.send({ type: 'triggers', projectId: this.project.id, triggers: db.triggers.list(this.project.id) });
  }

  runtimeInfo() {
    return {
      autoWakes: this.autoWakes,
      nextHeartbeat: this.nextHeartbeat,
      pendingForManager: db.messages.pending(this.project.id, 'manager').length,
      /** The task last dispatched to the developer and not yet reported done/blocked (highlighted on the board). */
      currentTask: this.currentTask,
    };
  }

  broadcastRuntime() {
    bus.send({ type: 'runtime', projectId: this.project.id, ...this.runtimeInfo() });
  }
}

// ======================= fallback helpers =======================

const linkLabel = (l: AgentLink) => `${getAdapter(l.adapter)?.name ?? l.adapter}${l.model ? `·${l.model}` : ''}`;
const linkKey = (l: AgentLink) => `${l.adapter}:${l.model ?? ''}`;
/** Links known not to work right now (limit until reset, auth for a while), shared by every project. */
const blockedLinks = new Map<string, number>();
function noteLimited(l: AgentLink, until: number | null) {
  blockedLinks.set(linkKey(l), until ?? Date.now() + 30 * 60_000);
}
export function isLinkBlocked(l: AgentLink) {
  const u = blockedLinks.get(linkKey(l));
  if (u && u > Date.now()) return true;
  if (u) blockedLinks.delete(linkKey(l));
  return false;
}
/** Observed limit hits per model (last 30 days), shown in the model picker. */
function recordModelLimit(l: AgentLink) {
  const all = db.kv.get<Record<string, number[]>>('modelLimits') ?? {};
  const cut = Date.now() - 30 * 86400_000;
  all[linkKey(l)] = [...(all[linkKey(l)] ?? []).filter((t) => t > cut), Date.now()];
  db.kv.set('modelLimits', all);
}

// ======================= transcripts =======================

function findClaudeSubagentTranscript(agentId: string): string | null {
  // A hook reports this id; never let it become a path segment (or climb out of the transcript folder).
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(agentId)) return null;
  const base = join(homedir(), '.claude', 'projects');
  try {
    for (const proj of readdirSync(base)) {
      let sessions: string[] = [];
      try {
        sessions = readdirSync(join(base, proj));
      } catch {
        continue;
      }
      for (const sess of sessions) {
        const p = join(base, proj, sess, 'subagents', `agent-${agentId}.jsonl`);
        if (existsSync(p)) return p;
      }
    }
  } catch {}
  return null;
}

function parseClaudeTranscript(path: string, role: Role): ChatItem[] {
  const out: ChatItem[] = [];
  let lines: string[] = [];
  try {
    lines = readFileSync(path, 'utf8').trimEnd().split('\n');
  } catch {
    return out;
  }
  for (const line of lines) {
    let e: any;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    const ts = e.timestamp ? Date.parse(e.timestamp) : Date.now();
    const content = e.message?.content;
    if (e.type === 'user') {
      if (typeof content === 'string') out.push(chatItem(role, 'user', content, { ts, from: role }));
      else
        for (const c of content ?? []) {
          if (c.type === 'text') out.push(chatItem(role, 'user', c.text, { ts, from: role }));
          if (c.type === 'tool_result') {
            const prev = out.find((i) => i.id === `tool-${c.tool_use_id}`);
            const text = Array.isArray(c.content) ? c.content.map((x: any) => x.text ?? '').join('\n') : String(c.content ?? '');
            if (prev) Object.assign(prev, { text: clip(text, 3000), status: c.is_error ? 'error' : 'ok' });
          }
        }
    } else if (e.type === 'assistant') {
      for (const c of content ?? []) {
        if (c.type === 'text' && c.text?.trim()) out.push(chatItem(role, 'agent', c.text, { ts }));
        if (c.type === 'thinking' && c.thinking?.trim()) out.push(chatItem(role, 'reasoning', c.thinking, { ts }));
        if (c.type === 'tool_use')
          out.push(
            chatItem(role, c.name === 'Bash' ? 'command' : 'tool', c.name === 'Bash' ? '' : clip(JSON.stringify(c.input ?? {}), 1500), {
              id: `tool-${c.id}`,
              ts,
              title: c.name === 'Bash' ? c.input?.command : c.name,
              status: 'running',
            }),
          );
      }
    }
  }
  return out;
}

// ======================= registry of project runtimes =======================

const runtimes = new Map<string, ProjectRuntime>();
const statusListeners = new Set<() => void>();

/** Called whenever any agent anywhere changes state (caffeinate listens). */
export function onAnyAgentStatus(l: () => void) {
  statusListeners.add(l);
}

export function runtime(projectId: string): ProjectRuntime {
  let rt = runtimes.get(projectId);
  if (!rt) {
    const p = db.projects.get(projectId);
    if (!p) throw new Error('project not found');
    rt = new ProjectRuntime(p);
    runtimes.set(projectId, rt);
  }
  return rt;
}

export function allRuntimes() {
  return [...runtimes.values()];
}

export async function disposeRuntime(projectId: string) {
  const rt = runtimes.get(projectId);
  runtimes.delete(projectId);
  await rt?.dispose();
}

export async function disposeAll() {
  await Promise.all([...runtimes.keys()].map(disposeRuntime));
}
