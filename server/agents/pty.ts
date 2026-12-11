import { classifyClaude } from '../fallback.ts';
import { parseResetText, updateClaudeFromStatusline } from '../usage.ts';
import { readFileSync } from 'node:fs';
import * as pty from 'node-pty';
import xtermHeadless from '@xterm/headless';
import type { AgentConfig } from '../types.ts';
import { agentEnv } from '../env.ts';
import { projectTmpEnv } from '../tmpfiles.ts';
import { handleClaudeSharedHook } from '../adapters/claudeShared.ts';
import { CodexRolloutWatcher } from '../adapters/codexRollout.ts';
import { AgentRuntime, type AgentHost } from './base.ts';
import { t } from '../i18n.ts';

const { Terminal: HeadlessTerminal } = xtermHeadless as unknown as typeof import('@xterm/headless');

/**
 * How we learn that a terminal agent finished a turn.
 * - claude-hooks: Claude Code hooks (SessionStart / UserPromptSubmit / Stop / Notification / ...) + status line.
 * - codex-notify: Codex `notify` program, called with agent-turn-complete.
 * - quiet: no integration; output silence means idle. For CLIs we know nothing about.
 */
export type Completion = 'claude-hooks' | 'codex-notify' | 'quiet';

export interface PtyLaunch {
  cmd: string;
  args: string[];
  env?: Record<string, string>;
  completion: Completion;
  /** Keys that submit a pasted prompt. */
  submit?: string;
  interruptKeys?: string;
  compactCommand?: string | null;
  quietMs?: number;
  /** Codex: follow ~/.codex/sessions for subagents and context usage. */
  rollout?: boolean;
}

const MAX_BUFFER = 600_000;
/** Same terminal bounds server/shells.ts and server/tools.ts use: xterm-headless allocates cols x rows cells. */
const MAX_COLS = 300;
const MAX_ROWS = 100;
/**
 * How long a turn that left only background shell commands running stays open. Claude resumes by itself when one
 * of them finishes (a backgrounded test run), but a dev server or a watcher never does, and holding the turn for it
 * would leave the agent "working" forever with every message queued behind it. Mutable for tests.
 */
/** Background task kinds that only wait on a command (Claude Code's background_tasks `type`). */
const WAITERS = new Set(['shell', 'monitor']);
const RESUMES_TURN = new Set(['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PermissionRequest', 'PreCompact', 'Stop', 'StopFailure']);
export const BACKGROUND_SHELL_GRACE = { ms: Number(process.env.SELFDRIVE_BG_SHELL_GRACE_MS) || 10 * 60_000 };
const OPTION_LINE = /^\s*(❯|›|>)?\s*(\d+\.\s*)?(Yes|No)\b/i;

/** Startup questions CLIs ask in the terminal, which we turn into UI cards (title: English, for the event log). */
const DIALOGS: { kind: 'bypass' | 'trust'; title: string; test: RegExp; yes: RegExp; no: RegExp }[] = [
  {
    kind: 'bypass',
    title: 'Accept bypass permissions mode?',
    test: /Bypass Permissions mode|Yes, I accept/i,
    yes: /Yes, I accept/i,
    no: /No, exit/i,
  },
  {
    kind: 'trust',
    title: 'Trust the folder?',
    test: /trust this folder|Do you trust|trust the (files|contents)|Accessing workspace/i,
    yes: /\bYes\b/i,
    no: /\bNo\b/i,
  },
];

/** What Claude Code prints under the cut-off turn ("Interrupted · What should Claude do instead?"). */
const INTERRUPTED = /\bInterrupted\b/;

export class PtyAgent extends AgentRuntime {
  readonly transport = 'pty';
  /** Claude and Codex TUIs both accept typing while busy and fold it into the running turn. */
  readonly canSteer: boolean;
  private term: pty.IPty | null = null;
  private screen: InstanceType<typeof HeadlessTerminal> | null = null;
  private chunks: string[] = [];
  private size = 0;
  private cols = 120;
  private rows = 34;
  private pending: string[] = [];
  private quietTimer: NodeJS.Timeout | null = null;
  private dialogTimer: NodeJS.Timeout | null = null;
  private shellTimer: NodeJS.Timeout | null = null;
  /** The turn's Stop came with only background commands left: what they are and the turn's last words. */
  private bgWait: { what: string; last: () => string | null } | null = null;
  private openDialog: string | null = null;
  private lastInjectAt = 0;
  /** Last Claude hook seen: an interrupt is only taken as the turn's end when Claude stayed silent after it. */
  private lastHookAt = 0;
  private interruptTimer: NodeJS.Timeout | null = null;
  private stopping = false;
  private watcher: CodexRolloutWatcher | null = null;

  constructor(
    host: AgentHost,
    config: AgentConfig,
    private launch: PtyLaunch,
  ) {
    super(host, config);
    this.canSteer = launch.completion !== 'quiet';
    if (host.termSize) {
      // A terminal size comes from a browser (or a paired machine through the relay) and is remembered per
      // project; xterm-headless sizes its buffer cols x rows, so bound it here and in resize() like
      // server/shells.ts and server/tools.ts do. An unbounded value is an unbounded allocation.
      this.cols = Math.min(Math.max(host.termSize.cols, 20), MAX_COLS);
      this.rows = Math.min(Math.max(host.termSize.rows, 5), MAX_ROWS);
    }
  }

  async start() {
    if (this.term) return;
    this.stopping = false;
    this.openDialog = null;
    this.setState('starting', null);
    this.chunks = [];
    this.size = 0;
    this.host.onPty('', true);
    this.screen?.dispose();
    this.screen = new HeadlessTerminal({ cols: this.cols, rows: this.rows, allowProposedApi: true });
    try {
      this.term = pty.spawn(this.launch.cmd, this.launch.args, {
        name: 'xterm-256color',
        cols: this.cols,
        rows: this.rows,
        cwd: this.host.project.path,
        env: agentEnv({ ...projectTmpEnv(this.host.project.id), TERM: 'xterm-256color', COLORTERM: 'truecolor', ...this.launch.env }),
      });
    } catch (err: any) {
      this.setState('error', `spawn failed: ${err.message}`);
      return;
    }
    this.term.onData((data) => this.onOutput(data));
    if (this.launch.rollout) {
      const prev = this.host.session;
      this.watcher = new CodexRolloutWatcher({
        cwd: this.host.project.path,
        since: Date.now(),
        knownId: prev?.resumable ? prev.sessionId : null,
        onMain: (id) => this.host.saveSession(id, true),
        onContext: (used, window) => this.setContext(used, window),
        onSubagent: (ev) => this.host.onSubagent(ev),
        onToolDone: (t) => this.host.onToolDone(t),
      });
      this.watcher.start();
    }
    this.term.onExit(({ exitCode }) => {
      this.term = null;
      this.watcher?.stop();
      this.watcher = null;
      for (const id of [...this.approvals.keys()]) this.resolveApproval(id, 'deny');
      this.onOutput(`\r\n\x1b[90m[selfdrive] process exited (${exitCode})\x1b[0m\r\n`);
      // onOutput sees the pre-exit state and may arm a fresh quiet/dialog timer; a dead process has no turn left.
      if (this.quietTimer) clearTimeout(this.quietTimer);
      if (this.interruptTimer) clearTimeout(this.interruptTimer);
      if (this.dialogTimer) clearTimeout(this.dialogTimer);
      this.quietTimer = null;
      this.dialogTimer = null;
      this.clearShellTimer();
      this.host.onEvent('agent', `${this.host.role} exited (${exitCode})`);
      this.setState(this.stopping || exitCode === 0 ? 'stopped' : 'error', this.stopping ? null : `exit ${exitCode}`);
    });
  }

  private onOutput(data: string) {
    this.chunks.push(data);
    this.size += data.length;
    while (this.size > MAX_BUFFER && this.chunks.length > 1) this.size -= this.chunks.shift()!.length;
    this.screen?.write(data);
    this.host.onPty(data);

    if (this.state === 'starting' && !this.openDialog) {
      // Let the screen settle before reading it.
      if (this.dialogTimer) clearTimeout(this.dialogTimer);
      this.dialogTimer = setTimeout(() => this.checkDialogs(), 400);
    }
    // Readiness / completion by silence where no hook tells us.
    if (this.state === 'starting' && this.launch.completion !== 'claude-hooks')
      this.armQuiet(2000, () => {
        if (!this.openDialog) this.becomeIdle();
      });
    if (this.state === 'working' && this.launch.completion === 'quiet')
      this.armQuiet(this.launch.quietMs ?? 8000, () => {
        this.becomeIdle();
        this.host.onTurnEnd({ lastMessage: null, reason: 'output went quiet' });
      });
  }

  /** Visible screen lines (rendered, not raw bytes). */
  private screenLines(): string[] {
    const buf = this.screen?.buffer.active;
    if (!buf) return [];
    const out: string[] = [];
    for (let i = buf.viewportY; i < buf.viewportY + this.rows; i++) out.push(buf.getLine(i)?.translateToString(true) ?? '');
    return out;
  }

  private dialogOptions(lines: string[]) {
    return lines.map((l, i) => ({ l, i })).filter(({ l }) => OPTION_LINE.test(l));
  }

  private checkDialogs() {
    if (this.state !== 'starting' || this.openDialog || !this.term) return;
    const lines = this.screenLines();
    const all = lines.join('\n');
    const dialog = DIALOGS.find((d) => d.test.test(all));
    if (!dialog) return;
    if (!this.dialogOptions(lines).some((o) => dialog.yes.test(o.l))) return;
    this.openDialog = dialog.kind;
    const body = lines
      .filter((l) => l.trim() && !/^[\s─━│╭╮╰╯]+$/.test(l))
      .slice(0, 16)
      .join('\n');
    void this.addApproval({
      id: `${this.host.role}-dialog-${dialog.kind}-${Date.now()}`,
      role: this.host.role,
      title: dialog.kind === 'bypass' ? t('Bypass permissions modu onaylansın mı?') : t('Klasöre güvenilsin mi?'),
      detail: body,
      options: [
        { id: 'yes', label: t('Evet'), kind: 'allow' },
        { id: 'no', label: t('Hayır (ajan kapanır)'), kind: 'deny' },
      ],
      autoOption: 'yes',
      source: 'dialog',
    }).then((choice) => this.answerDialog(dialog, choice === 'yes'));
  }

  /** Move the menu cursor to the wanted option and press Enter. */
  private async answerDialog(dialog: (typeof DIALOGS)[number], yes: boolean) {
    const options = this.dialogOptions(this.screenLines());
    const cur = Math.max(0, options.findIndex((o) => /^\s*(❯|›|>)/.test(o.l)));
    const want = options.findIndex((o) => (yes ? dialog.yes : dialog.no).test(o.l));
    if (want >= 0 && this.term) {
      const diff = want - cur;
      for (let k = 0; k < Math.abs(diff); k++) {
        this.term.write(diff > 0 ? '\x1b[B' : '\x1b[A');
        await new Promise((r) => setTimeout(r, 80));
      }
      await new Promise((r) => setTimeout(r, 150));
      this.term?.write('\r');
    }
    this.host.onEvent('dialog', `${this.host.role}: answered "${dialog.title}" with ${yes ? 'yes' : 'no'}`);
    // A second dialog (e.g. bypass after trust) may follow; give the screen time to redraw.
    setTimeout(() => {
      this.openDialog = null;
      this.checkDialogs();
    }, 1200);
  }

  private armQuiet(ms: number, fn: () => void) {
    if (this.quietTimer) clearTimeout(this.quietTimer);
    this.quietTimer = setTimeout(() => {
      this.quietTimer = null;
      fn();
    }, ms);
  }

  private becomeIdle() {
    this.setState('idle', null);
    const next = this.pending.shift();
    if (next !== undefined) void this.send(next);
  }

  private clearShellTimer() {
    if (this.shellTimer) clearTimeout(this.shellTimer);
    this.shellTimer = null;
    this.bgWait = null;
  }

  /** Ends a turn that only background commands keep open (grace over, or new work is waiting for the agent). */
  override endBackgroundWait(why: string): boolean {
    const w = this.bgWait;
    if (!this.shellTimer || !w) return false;
    this.clearShellTimer();
    if (this.state !== 'working') return false;
    this.host.onEvent('agent', `${this.host.role}: turn over (${why}); background command(s) left running: ${w.what}`);
    this.becomeIdle();
    this.host.onTurnEnd({ lastMessage: w.last(), reason: 'stop hook (background commands left running)' });
    return true;
  }

  async stop() {
    this.stopping = true;
    if (this.shellTimer) clearTimeout(this.shellTimer);
    this.shellTimer = null;
    if (this.quietTimer) clearTimeout(this.quietTimer);
    if (this.interruptTimer) clearTimeout(this.interruptTimer);
    if (this.dialogTimer) clearTimeout(this.dialogTimer);
    const t = this.term;
    if (!t) return this.setState('stopped', null);
    await new Promise<void>((resolve) => {
      const done = setTimeout(() => {
        try {
          t.kill('SIGKILL');
        } catch {}
        resolve();
      }, 4000);
      t.onExit(() => {
        clearTimeout(done);
        resolve();
      });
      try {
        t.kill('SIGTERM');
      } catch {
        clearTimeout(done);
        resolve();
      }
    });
  }

  async send(text: string) {
    if (!this.term || this.state === 'starting') {
      this.pending.push(text);
      return;
    }
    this.lastInjectAt = Date.now();
    // Bracketed paste keeps multi-line prompts as one message; Enter submits it.
    this.term.write(`\x1b[200~${text.replace(/\r?\n/g, '\r')}\x1b[201~`);
    await new Promise((r) => setTimeout(r, 300));
    this.term?.write(this.launch.submit ?? '\r');
    if (this.state === 'idle') {
      this.setState('working', null);
      this.host.onTurnStart('selfdrive');
    }
  }

  async interrupt() {
    this.term?.write(this.launch.interruptKeys ?? '\x1b');
    // Claude Code runs no Stop hook when a turn is interrupted, so without this the agent would look busy until
    // its next Stop and every message for it would wait. Once the screen shows the interrupt and no hook has
    // arrived since, the turn is over.
    if (this.launch.completion !== 'claude-hooks' || this.state !== 'working') return;
    const at = Date.now();
    let tries = 0;
    const check = () => {
      this.interruptTimer = null;
      if (this.state !== 'working' || this.lastHookAt > at || this.openDialog) return;
      const tail = this.screenLines().slice(-12).join('\n');
      if (INTERRUPTED.test(tail)) {
        this.clearShellTimer();
        this.tool = null;
        this.host.onEvent('agent', `${this.host.role}: turn interrupted`);
        this.becomeIdle();
        this.host.onTurnEnd({ lastMessage: null, reason: 'interrupted' });
        return;
      }
      if (++tries < 10) this.interruptTimer = setTimeout(check, 1000);
    };
    if (this.interruptTimer) clearTimeout(this.interruptTimer);
    this.interruptTimer = setTimeout(check, 1500);
  }

  async compact() {
    if (!this.launch.compactCommand || !this.term) return;
    this.term.write(this.launch.compactCommand);
    await new Promise((r) => setTimeout(r, 200));
    this.term?.write('\r');
  }

  write(data: string) {
    if (!this.term) return;
    this.term.write(data);
    if (this.launch.completion === 'quiet' && this.state === 'idle' && data.includes('\r')) {
      this.setState('working', null);
      this.host.onTurnStart('direct');
    }
  }

  resize(cols: number, rows: number) {
    if (cols < 20 || rows < 5) return;
    // Bounded like every other terminal surface in the codebase: the value comes from a browser (possibly a
    // paired machine's) and xterm-headless allocates cols x rows.
    const c = Math.min(cols, MAX_COLS);
    const r = Math.min(rows, MAX_ROWS);
    this.cols = c;
    this.rows = r;
    try {
      this.term?.resize(c, r);
      this.screen?.resize(c, r);
    } catch {}
  }

  buffer() {
    return this.chunks.join('');
  }

  screenSize() {
    return { cols: this.cols, rows: this.rows };
  }

  pid() {
    return this.term?.pid ?? null;
  }

  handleHook(event: string, p: any): unknown {
    if (!p?.agent_id) this.lastHookAt = Date.now();
    // Claude is active again only when the main agent takes a turn or a tool; its next Stop decides about the turn.
    // Not SubagentStart/SubagentStop: Claude Code runs a helper agent right after a turn ends (seen 2 s after Stop),
    // and a subagent's own tool calls carry agent_id.
    if (this.shellTimer && RESUMES_TURN.has(event) && !p?.agent_id) {
      this.clearShellTimer();
      if (event !== 'Stop') this.host.onEvent('agent', `${this.host.role}: Claude is active again (${event}); its next Stop decides about the turn`);
    }
    if (this.launch.completion === 'claude-hooks') {
      const shared = handleClaudeSharedHook(this, this.host, event, p, { canDefer: true });
      if (shared !== undefined) return shared;
    }
    switch (event) {
      // ---- Claude Code hooks ----
      case 'SessionStart':
        if (p?.session_id) {
          // A brand-new session has nothing to resume until its first turn ends (Stop marks it resumable).
          const cur = this.host.session;
          this.host.saveSession(p.session_id, !!cur?.resumable && cur.sessionId === p.session_id);
        }
        if (p?.source === 'compact') this.host.onCompact('done');
        if (this.state === 'starting' || this.state === 'stopped') {
          // The TUI is drawn but needs a moment before it accepts input.
          setTimeout(() => {
            this.openDialog = null;
            if (this.state === 'starting') this.becomeIdle();
          }, 800);
        }
        break;
      case 'UserPromptSubmit':
        if (this.state !== 'working') {
          this.setState('working', null);
          this.host.onTurnStart(Date.now() - this.lastInjectAt < 5000 ? 'selfdrive' : 'direct');
        }
        break;
      case 'Stop': {
        this.tool = null;
        if (p?.session_id) this.host.saveSession(p.session_id, true);
        // Background subagents/tasks still running: Claude resumes on its own when they finish,
        // so the work is not over and nobody should be told it is.
        // Newer CLIs report their own background list; it is authoritative for the turn. The DB rows are the
        // fallback for older CLIs — and `max` would let a stale row (a missed SubagentStop) pin the turn forever.
        const listed: any[] | null = Array.isArray(p?.background_tasks) ? p.background_tasks : null;
        // Commands and monitors only wait on something; subagents do real work and keep the turn open.
        const shells = listed ? listed.filter((b) => WAITERS.has(b?.type)) : [];
        const bg = listed ? listed.length - shells.length : this.host.runningSubagents();
        const last = () => (typeof p?.last_assistant_message === 'string' ? p.last_assistant_message : lastAssistantFromTranscript(p?.transcript_path));
        const kinds = (listed ?? []).map((b) => `${b?.type ?? '?'} "${String(b?.description || b?.command || b?.id || '').slice(0, 60)}"`).join('; ');
        if (bg > 0) {
          this.setState('working', t('arka planda {n} iş sürüyor', { n: bg + shells.length }));
          this.host.onEvent('agent', `${this.host.role}: turn held open by background work: ${kinds || `${bg} running subagent(s)`}`);
          break;
        }
        if (shells.length) {
          const what = shells.map((b) => String(b?.description || b?.command || b?.id || 'shell').slice(0, 80)).join('; ');
          // The agent already reported (or asked), or new work is waiting for it: a command still running in the
          // background (often a wait loop) must not keep the others waiting. It goes on; the turn is over.
          if (this.host.turnSettled()) {
            this.host.onEvent('agent', `${this.host.role}: turn over; work reported or waiting, background command(s) left running: ${what}`);
            this.becomeIdle();
            this.host.onTurnEnd({ lastMessage: last(), reason: 'stop hook (settled, background commands left running)' });
            break;
          }
          // Only commands left: wait a while for one to finish and wake Claude, then call the turn over.
          this.setState('working', t('arka planda {n} iş sürüyor', { n: shells.length }));
          this.bgWait = { what, last };
          this.host.onEvent('agent', `${this.host.role}: only background commands left (${what}); the turn ends in ${Math.round(BACKGROUND_SHELL_GRACE.ms / 60_000)} min unless Claude resumes`);
          this.shellTimer = setTimeout(() => this.endBackgroundWait('grace period over'), BACKGROUND_SHELL_GRACE.ms);
          break;
        }
        this.becomeIdle();
        this.host.onTurnEnd({ lastMessage: last(), reason: 'stop hook' });
        break;
      }
      case 'StopFailure': {
        // The turn ended on an API error instead of Stop (rate limit, auth, overload): it is over all the same.
        this.tool = null;
        const err = String(p?.error ?? '');
        const text = [p?.last_assistant_message, p?.error_details, this.screenLines().join('\n')].filter(Boolean).join('\n');
        this.becomeIdle();
        // the failure first: the orchestrator decides (retry / next link) before the usual turn-end follow-ups
        this.host.onFailure(classifyClaude(err, [p?.error_details, text].filter(Boolean).join('\n')));
        this.host.onTurnEnd({ lastMessage: p?.last_assistant_message ?? `API error: ${err}`, reason: `stop failure (${err})` });
        break;
      }
      case 'Notification': {
        // Permission prompts arrive through PermissionRequest; this surfaces anything else waiting on a human.
        const msg: string = p?.message ?? '';
        if (msg && !/waiting for your input/i.test(msg)) this.host.onEvent('notice', `${this.host.role}: ${msg}`);
        break;
      }
      case 'StatusLine': {
        updateClaudeFromStatusline(p?.rate_limits);
        const cw = p?.context_window;
        if (cw) {
          const cu = cw.current_usage;
          const used = cu
            ? (cu.input_tokens ?? 0) + (cu.cache_creation_input_tokens ?? 0) + (cu.cache_read_input_tokens ?? 0)
            : (cw.total_input_tokens ?? 0);
          const window = cw.context_window_size ?? null;
          if (typeof cw.used_percentage === 'number' && window) this.setContext(Math.round((cw.used_percentage / 100) * window), window);
          else this.setContext(used, window);
        }
        break;
      }
      // ---- Codex notify ----
      case 'codex-notify':
        if (p?.type === 'agent-turn-complete') {
          if (p['thread-id']) this.host.saveSession(p['thread-id'], true);
          this.becomeIdle();
          this.host.onTurnEnd({ lastMessage: p['last-assistant-message'] ?? null, reason: 'codex notify' });
        }
        break;
    }
    return undefined;
  }
}

/** Last assistant text from a Claude Code transcript (JSONL). */
export function lastAssistantFromTranscript(path: unknown): string | null {
  if (typeof path !== 'string') return null;
  let lines: string[];
  try {
    lines = readFileSync(path, 'utf8').trimEnd().split('\n');
  } catch {
    return null;
  }
  for (let i = lines.length - 1; i >= 0 && i > lines.length - 400; i--) {
    let e: any;
    try {
      e = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (e.type !== 'assistant') continue;
    const content = e.message?.content;
    const text = Array.isArray(content)
      ? content.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n')
      : typeof content === 'string'
        ? content
        : '';
    if (text.trim()) return text.trim();
  }
  return null;
}
