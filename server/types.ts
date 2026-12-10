// Shared types between the daemon and the web UI. Keep this file dependency-free.

/** Role an agent plays in a project. Kept as a string union so new roles can be added later. */
export type Role = 'manager' | 'developer' | 'auditor';
export const ROLES: Role[] = ['manager', 'developer', 'auditor'];
export const ROLE_LABEL_TR: Record<Role, string> = { manager: 'Yönetici', developer: 'Yazılımcı', auditor: 'Denetçi' };

/** Branch watcher data may already carry `sd/`; labels must never show it twice. */
export const sdBranchLabel = (branch: string) => (branch.startsWith('sd/') ? branch : `sd/${branch}`);

/** How the UI shows an agent: a chat transcript or a live terminal. */
export type View = 'chat' | 'terminal';
export const ROLE_VIEW: Record<Role, View> = { manager: 'chat', developer: 'terminal', auditor: 'chat' };

export type AgentState = 'stopped' | 'starting' | 'idle' | 'working' | 'waiting' | 'error';

/** One link of an agent: which CLI, model, effort and permission. */
export interface AgentLink {
  /** Adapter id from the registry: claude, codex, opencode, or a custom one. */
  adapter: string;
  model: string | null;
  effort: string | null;
  /** Adapter-specific permission preset id. */
  permission: string;
}

export interface AgentConfig extends AgentLink {
  /**
   * Backups, in order (at most 4: five links with the primary). On a provider failure the orchestrator retries,
   * then moves down this list; it goes back to the primary when the current task is done (server/fallback.ts).
   */
  fallbacks?: AgentLink[];
}

export interface ProjectSettings {
  /** 0 = off. */
  heartbeatMin: number;
  /** When false, agents never wake each other; only the user drives. */
  autopilot: boolean;
  /**
   * Unattended mode: approvals and startup dialogs are accepted automatically and the manager is
   * woken whenever the board has work while both agents sit idle.
   */
  fullAuto: boolean;
  /** Safety fuse: max automatic manager wake-ups without user input. 0 = unlimited. */
  maxAutoWakes: number;
  agents: Record<Role, AgentConfig>;
  /** Extra standing instructions per role, appended to the system prompt. */
  instructions: Record<Role, string>;
  /** Independent auditor agent: verifies every "done" report before the task may close. */
  auditor: boolean;
  /** "Definition of done": shell commands SelfDrive itself runs after a done report (one per line in the UI). */
  doneChecks: string[];
  /** Ids of bundled skills (skills/catalog.json) enabled for this project. */
  skills: string[];
  /** Tasks the developer may have in progress at once (0 = no limit). */
  wipLimit: number;
  /** When a phase (P03…) has no actionable work left: ask the user before starting the next one, or go on. */
  phaseAdvance: 'ask' | 'auto';
  /**
   * The user's own version of a role's rules (the part of the system prompt above the generated tool list, language
   * and project files). Empty = SelfDrive's default. `promptBase` is a hash of the default the user started from, so
   * the UI can say when SelfDrive's default changed underneath an override.
   */
  promptOverride: Record<Role, string>;
  promptBase: Record<Role, string>;
  /** Where this project runs (server_resolve picks one by name or alias; agents never guess a target). */
  servers: ServerTarget[];
  /** Bekçi pushes the current branch once this many commits are waiting (never force, never pull). */
  autoPush: { enabled: boolean; every: number };
}

export interface ServerTarget {
  id: string;
  name: string;
  /** Other names the user may use for it ("Ahmet", "ahmet'in sunucusu"). */
  aliases: string[];
  env: 'production' | 'staging' | 'test' | 'other';
  host: string;
  user: string;
  port: number | null;
  /** Path of the SSH key on this machine; never the key itself. */
  keyPath: string;
  /** Folder of the deployment on the server. */
  path: string;
  /** How to deploy there (a command or the steps). */
  deploy: string;
  notes: string;
}

/** Bekçi's destructive-command guard (server/guard.ts). */
export type GuardAction = 'allow' | 'warn' | 'block';
export interface GuardRule {
  id: string;
  label: string;
  /** A regular expression tested against the command (case-insensitive). */
  pattern: string;
  action: GuardAction;
  /** Built-in rules cannot be deleted, only switched. */
  builtin?: boolean;
}
export interface GuardHit {
  ts: number;
  projectId: string;
  project: string;
  role: Role;
  ruleId: string;
  rule: string;
  action: GuardAction;
  /** warned = stopped the first time; passed = the same command came back and was let through; blocked. */
  outcome: 'warned' | 'passed' | 'blocked';
  command: string;
}

export interface SkillView {
  id: string;
  title: string;
  summary: string;
  source: string;
  license: string;
  priority?: string;
  /** 'user' for skills added from the UI; bundled ones cannot be deleted. */
  origin?: string;
  url?: string;
  enabled: boolean;
  files: string[];
  use: Partial<Record<Role, string>>;
}

/** One entry in a task's verification history. */
export interface Evidence {
  id: number;
  projectId: string;
  taskId: number | null;
  kind: 'checkpoint' | 'observation' | 'checks' | 'verdict' | 'override';
  /** Who produced it: system (SelfDrive), manager, auditor, user. */
  by: string;
  data: any;
  ts: number;
}

/** What SelfDrive saw while the developer worked on a task, set against what its report claims. */
export interface Observation {
  headBefore: string | null;
  headAfter: string | null;
  commits: string[];
  files: { path: string; status: string }[];
  commands: { cmd: string; ok: boolean | null; output: string }[];
  flags: { level: 'warn' | 'info'; text: string }[];
  claim: string;
  git: boolean;
}

export interface CheckResult {
  cmd: string;
  code: number | null;
  ok: boolean;
  output: string;
  ms: number;
}

export interface Verdict {
  /** pass: proven. fail: implementation/tests wrong. needs_evidence: may be right, but not proven. */
  verdict: 'pass' | 'fail' | 'needs_evidence';
  summary: string;
  criteria: { item: string; ok: boolean; note?: string }[];
}

export interface Project {
  id: string;
  name: string;
  path: string;
  createdAt: number;
  settings: ProjectSettings;
  /** The user wants this project running (survives daemon restarts; "resume" starts it again). */
  running: boolean;
  lastActiveAt: number | null;
  /** Paused by the user: "pausing" while agents bring their work to a safe point, then "paused". */
  hold: ProjectHold | null;
  /** Projelendirme (planning) mode: a wizard and a manager run that end when the user accepts the plan. */
  planning: PlanningState | null;
}

export interface StackOption {
  name: string;
  summary: string;
  components: string[];
  pros: string[];
  cons: string[];
  /** Why it fits this project. */
  fit: string;
}

export interface PlanningState {
  /** stacks: the manager is proposing stacks; choose: the user picks; planning: the manager plans; review: the user reviews. */
  stage: 'stacks' | 'choose' | 'planning' | 'review' | 'accepted';
  brief: { goal: string; users: string; features: string; constraints: string; existingCode: boolean };
  stackOptions: StackOption[];
  /** The chosen stack, as text (an option or the user's own). */
  stack: string | null;
  round: number;
  plan: {
    summary: string;
    phases: { phase: string; goal: string }[];
    docs: string[];
    checks: { item: string; ok: boolean; note?: string }[];
    openQuestions: string[];
  } | null;
  feedback: string[];
  startedAt: number;
  updatedAt: number;
}

export interface ProjectHold {
  state: 'pausing' | 'paused';
  since: number;
  /** Roles that were mid-turn when the pause was asked; they are told to continue on resume. */
  interrupted: Role[];
  /** Why: the user, a usage limit, memory pressure (watchdog). Missing = the user. */
  reason?: 'user' | 'limit' | 'memory';
  /** Automatic resume time (ms), e.g. when a usage limit resets. */
  resumeAt?: number | null;
  /** One line for the overlay ("Claude 5 saatlik limit doldu"). */
  note?: string | null;
}

/** One entry of a task's history (kanban timeline). */
export interface TaskHistoryItem {
  ts: number;
  taskId: number;
  title: string;
  kind: 'created' | 'status' | 'comment' | 'edited' | 'deleted' | 'verdict';
  by: string;
  from?: string | null;
  to?: string | null;
  text?: string | null;
}

export type TaskStatus = 'backlog' | 'todo' | 'in_progress' | 'review' | 'done' | 'blocked';
export const TASK_STATUSES: TaskStatus[] = ['backlog', 'todo', 'in_progress', 'review', 'done', 'blocked'];
export type TaskPriority = 'low' | 'normal' | 'high' | 'urgent';

export interface Task {
  id: number;
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  sort: number;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  comments: number;
}

export interface TaskComment {
  id: number;
  taskId: number;
  author: string;
  text: string;
  ts: number;
}

export type Party = Role | 'user' | 'system';
/** `resume`: SelfDrive carrying on an interrupted turn (retry after an API error, hand-over to a backup) — delivered even with autopilot off. */
export type MessageKind = 'task' | 'request' | 'question' | 'answer' | 'note' | 'report' | 'system' | 'user' | 'resume';

/** Everything addressed to an agent goes through this persistent mailbox. */
export interface AgentMessage {
  id: number;
  projectId: string;
  sender: Party;
  recipient: Role;
  kind: MessageKind;
  text: string;
  taskId: number | null;
  /** pending: not yet in the agent's context. delivered: handed to the agent as a user turn. */
  status: 'pending' | 'delivered';
  /** Whether this message alone is reason to start a turn (notes ride along with the next one). */
  wake: boolean;
  /** Deliver into a running turn when the transport allows it. */
  steer: boolean;
  createdAt: number;
  deliveredAt: number | null;
}

export interface Subagent {
  id: string;
  projectId: string;
  /** The SelfDrive agent that spawned it. */
  role: Role;
  agentType: string;
  description: string;
  prompt: string;
  status: 'running' | 'done' | 'failed';
  startedAt: number;
  endedAt: number | null;
  lastMessage: string | null;
  toolCalls: number;
  lastTool: string | null;
  /** Claude: transcript JSONL. Codex: thread id. */
  transcriptPath: string | null;
  threadId: string | null;
}

/** An agent cannot go on without the user: shown as an alert dialog until answered. */
export interface Attention {
  id: number;
  projectId: string;
  role: Role;
  /** What stops it, with evidence. */
  reason: string;
  /** Exactly what it wants from the user. */
  need: string;
  options: string[];
  /** true when SelfDrive raised it because the agent stopped without saying why. */
  auto: boolean;
  /** Something the user approves or rejects in the dialog, applied by SelfDrive on approval. */
  action: AttentionAction | null;
  status: 'open' | 'answered' | 'dismissed';
  answer: string | null;
  createdAt: number;
  resolvedAt: number | null;
}

export type AttentionAction =
  | {
      type: 'skills';
      enable: { id: string; reason: string }[];
      disable: { id: string; reason: string }[];
    }
  /** The auto-wake fuse tripped and switched autopilot off: the user decides whether the manager goes on. */
  | { type: 'fuse'; wakes: number; max: number };

export type ChatKind = 'user' | 'agent' | 'reasoning' | 'tool' | 'command' | 'file' | 'system' | 'error';

export interface ChatItem {
  id: string;
  role: Role;
  kind: ChatKind;
  text: string;
  title?: string;
  status?: string;
  /** Who wrote a user-kind item: user, developer, system, trigger, heartbeat. */
  from?: string;
  ts: number;
}

export interface TimelineEvent {
  id: number;
  projectId: string;
  type: string;
  text: string;
  ts: number;
}

export type TriggerEvent =
  | 'developer_turn_end'
  | 'developer_report'
  | 'developer_question'
  | 'manager_turn_end'
  | 'task_status'
  | 'heartbeat'
  | 'compact';
export const TRIGGER_EVENTS: TriggerEvent[] = [
  'developer_turn_end',
  'developer_report',
  'developer_question',
  'manager_turn_end',
  'task_status',
  'heartbeat',
  'compact',
];

export interface Trigger {
  id: number;
  projectId: string;
  event: TriggerEvent;
  /** Optional regex tested against the event text. */
  match: string | null;
  target: Role;
  message: string;
  enabled: boolean;
  createdBy: string;
  createdAt: number;
}

export interface ApprovalOption {
  id: string;
  label: string;
  kind: 'allow' | 'deny' | 'defer';
}

export interface Approval {
  id: string;
  role: Role;
  title: string;
  detail: string;
  options: ApprovalOption[];
  /** Option chosen automatically in full-auto mode. */
  autoOption?: string;
  source: 'permission' | 'dialog' | 'question';
  /** Harmless even for a read-only agent (reading, SelfDrive's own tools): full-auto may allow it there too. */
  readOnlySafe?: boolean;
}

export interface ContextUsage {
  used: number;
  window: number | null;
  percent: number | null;
}

export interface AgentStatus {
  role: Role;
  state: AgentState;
  adapter: string;
  model: string | null;
  transport: string;
  detail: string | null;
  context: ContextUsage | null;
  sessionId: string | null;
  queue: number;
  approvals: Approval[];
  /** Settings changed while it was busy: it restarts on the same session when the turn ends. */
  pendingRestart: boolean;
  /** One line, in the UI's language: what this agent is doing or waiting for right now. */
  activity: string;
  /** The tool call in flight, when the transport tells us. */
  tool: RunningTool | null;
  /** Which link of the chain runs now: 0 = the primary. */
  link: { index: number; total: number; reason: string | null };
  /** Retrying the same link after a transient error: attempt n of max, next try at. */
  retry: { n: number; max: number; at: number } | null;
}

export interface RunningTool {
  name: string;
  detail: string;
  since: number;
}

export interface ProcInfo {
  pid: number;
  ppid: number;
  /** Depth below the agent's own process (1 = direct child). */
  depth: number;
  command: string;
  kind: 'shell' | 'mcp' | 'server' | 'agent' | 'system' | 'process';
  ageSec: number;
  cpu: number;
  memMb: number;
  ports: number[];
}

export interface AgentProcesses {
  role: Role;
  rootPid: number | null;
  processes: ProcInfo[];
}

/**
 * A process an agent started that outlived the process it ran under (a test script that died and left its
 * browser, a dev server from before a restart). Shown with everything below it summed in.
 */
export interface LeftProc {
  pid: number;
  role: Role;
  command: string;
  kind: ProcInfo['kind'] | 'browser';
  ageSec: number;
  /** Since when it has been left behind, ms. */
  leftAt: number;
  /** The process and everything under it. */
  procs: number;
  cpu: number;
  memMb: number;
  ports: number[];
  /** A left-behind headless browser is stopped by SelfDrive at this time (ms); null = it stays until stopped. */
  reapAt: number | null;
}

export interface ProjectTmp {
  path: string;
  sizeMb: number;
  entries: number;
  stale: number;
  checkedAt: number;
}

export interface ProjectProcesses {
  agents: AgentProcesses[];
  left: LeftProc[];
  tmp: ProjectTmp | null;
}

export interface ModelOption {
  id: string;
  label: string;
  efforts?: string[];
  isDefault?: boolean;
}

export interface PermissionOption {
  id: string;
  label: string;
  dangerous?: boolean;
}

export interface AdapterInfo {
  id: string;
  name: string;
  installed: boolean;
  version: string | null;
  /** Which views this adapter can serve. */
  views: View[];
  models: ModelOption[];
  permissions: PermissionOption[];
  defaultPermission: string;
  efforts: string[];
  custom: boolean;
}

export interface GlobalSettings {
  /** macOS: keep the Mac awake. running = while any project is running. */
  caffeinate: 'off' | 'running' | 'always';
  caffeinateDisplay: boolean;
  /** Start projects that were running when the daemon stopped. */
  autoResume: boolean;
  /** Language of everything a person reads from the agents (chat, verdicts, comments, reports). */
  language: string;
  /** Interface language last chosen in a browser (i18n/index.ts): messages sent to every screen use it. */
  uiLanguage: string;
  /** Bekçi (server/watchdog.ts) thresholds, in minutes; autoKillMin 0 = never cut a turn. */
  watchdog: { enabled: boolean; toolWarnMin: number; toolAlertMin: number; autoKillMin: number; memoryPause: boolean };
  /** Daily project report (server/report.ts) at this local time ("08:00"). */
  report: { enabled: boolean; time: string };
  /** The agents' own headless browser (Playwright MCP, server/browserMcp.ts). */
  agentBrowser: boolean;
  /** Look for a newer SelfDrive release on GitHub (server/releaseCheck.ts); the update itself always waits for the user. */
  updateCheck: boolean;
  /** Destructive-command guard: the user's choice per rule (built-in ids) plus their own rules. */
  guard: { rules: Record<string, GuardAction>; custom: GuardRule[] };
}

export interface ToolInfo {
  name: string;
  description: string;
}

export interface AgentBrief {
  role: Role;
  systemPrompt: string;
  /** The editable rules part: what the agent gets now, SelfDrive's default, and whether that default moved on. */
  rules: string;
  defaultRules: string;
  overridden: boolean;
  defaultChanged: boolean;
  skillPath: string;
  skill: string;
  tools: ToolInfo[];
  mcpUrl: string;
}

/** Server -> browser WebSocket messages. */
export type ServerMessage =
  | { type: 'tools'; id: string; state: 'running' | 'ok' | 'error' }
  | { type: 'shared'; projectId: string }
  | { type: 'mail'; projectId: string }
  | { type: 'shell'; id: string; data: string }
  | { type: 'shell-exit'; id: string; code: number }
  | { type: 'shells' }
  | { type: 'task'; projectId: string; task: Task }
  | { type: 'task-removed'; projectId: string; id: number }
  | { type: 'tool-term'; id: string; data: string }
  | { type: 'tool-term-exit'; id: string; code: number }
  | { type: 'projects'; projects: Project[] }
  | { type: 'agent'; projectId: string; status: AgentStatus }
  | { type: 'pty'; projectId: string; role: Role; data: string }
  | { type: 'pty-reset'; projectId: string; role: Role; data: string; cols?: number; rows?: number }
  | { type: 'chat'; projectId: string; item: ChatItem }
  | { type: 'chat-delta'; projectId: string; role: Role; itemId: string; delta: string }
  | { type: 'tasks'; projectId: string; tasks: Task[] }
  | { type: 'event'; projectId: string; event: TimelineEvent }
  | { type: 'triggers'; projectId: string; triggers: Trigger[] }
  | { type: 'runtime'; projectId: string; autoWakes: number; nextHeartbeat: number | null; pendingForManager: number; currentTask: number | null }
  | { type: 'message'; projectId: string; message: AgentMessage }
  | { type: 'subagent'; projectId: string; subagent: Subagent }
  | { type: 'global'; settings: GlobalSettings; caffeinated: boolean }
  | { type: 'points'; projectId: string }
  | { type: 'report'; projectId: string; id: string; title: string; summary: string }
  | { type: 'watchdog'; state: import('./watchdog.ts').WatchdogState }
  | { type: 'usage'; usage: import('./usage.ts').ProviderUsage[] }
  | { type: 'release'; view: any }
  | { type: 'update'; state: { phase: 'idle' | 'pausing' | 'restarting' | 'resuming'; detail: string; waiting: string[]; since: number | null; done?: boolean } }
  | { type: 'attention'; projectId: string; attention: Attention }
  | { type: 'processes'; projectId: string; agents: AgentProcesses[]; left?: LeftProc[]; tmp?: ProjectTmp | null }
  | { type: 'evidence'; projectId: string; evidence: Evidence }
  | { type: 'verifying'; projectId: string; taskId: number; step: string | null }
  /** The Telegram bot's state changed (server/telegram.ts); the settings screen fetches it again. */
  | { type: 'telegram' };

/** Browser -> server WebSocket messages. */
export type ClientMessage =
  | { type: 'pty-input'; projectId: string; role: Role; data: string }
  | { type: 'pty-resize'; projectId: string; role: Role; cols: number; rows: number }
  | { type: 'pty-attach'; projectId: string; role: Role }
  | { type: 'tool-term-input'; id: string; data: string }
  | { type: 'tool-term-resize'; id: string; cols: number; rows: number }
  | { type: 'shell-input'; id: string; data: string }
  | { type: 'shell-resize'; id: string; cols: number; rows: number };
