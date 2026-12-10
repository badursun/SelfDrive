import { createDoc, updateDoc, writeDoc } from './projectDocs.ts';
import { describeServer, resolveServer } from './servers.ts';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { readSkill } from './config.ts';
import { catalog, readSkillFile, skillInfo } from './skills.ts';
import * as db from './db.ts';
import * as mail from './mail.ts';
import { runtime, type ProjectRuntime } from './orchestrator.ts';
import { cleanTmp, latestProcesses, processOwner, stopLeft } from './processes.ts';
import { sdBranchLabel, TASK_STATUSES, TRIGGER_EVENTS, type Role, type Task, type TaskStatus, type ToolInfo } from './types.ts';
import { t } from './i18n.ts';
import { managerSend, shareToPhone } from './telegram.ts';
import { attachBlock, shareFromDisk } from './files.ts';

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
const taskLine = (t: Task) => `#${t.id} [${t.status}] (${t.priority}) ${t.title}${t.comments ? ` · ${t.comments} comment(s)` : ''}`;
const statusEnum = z.enum(TASK_STATUSES as [TaskStatus, ...TaskStatus[]]);
const priorityEnum = z.enum(['low', 'normal', 'high', 'urgent']);
const other = (r: Role): Role => (r === 'manager' ? 'developer' : 'manager');
const ROLE_NAME: Record<Role, string> = { manager: 'Manager', developer: 'Developer', auditor: 'Auditor' };
const ALL: Role[] = ['manager', 'developer', 'auditor'];

interface Ctx {
  rt: ProjectRuntime;
  projectId: string;
  role: Role;
}

/**
 * MCP tool annotations, all four on every tool (hosts warn before destructive calls; some directories reject tools
 * that leave one out). openWorld = reaches beyond this machine's SelfDrive: only the shared-project mailbox does.
 */
type Hints = { readOnly: boolean; destructive: boolean; idempotent: boolean; openWorld: boolean };
const hint = (readOnly: boolean, destructive: boolean, idempotent: boolean, openWorld: boolean): Hints => ({ readOnly, destructive, idempotent, openWorld });
/** Reads SelfDrive's own state. */
const READ = hint(true, false, true, false);
/** Adds something (a task, comment, message, report); calling twice adds twice. */
const ADD = hint(false, false, false, false);
/** Sets a value; the same call again changes nothing. */
const SET = hint(false, false, true, false);
/** Overwrites what was there (task fields, a document). */
const REPLACE = hint(false, true, true, false);
/** Removes or stops something (a task, a trigger, a process, temporary files, a question). */
const REMOVE = hint(false, true, true, false);
/** Cuts the developer's running turn or compacts its context. */
const INTERRUPT = hint(false, true, false, false);
/** Writes to the agents of the other machine (shared project). */
const MAIL_SEND = hint(false, false, false, true);
const MAIL_CLOSE = hint(false, false, true, true);

interface ToolDef {
  name: string;
  roles: Role[];
  hints: Hints;
  description: string | ((role: Role) => string);
  input?: z.ZodRawShape;
  run: (args: any, ctx: Ctx) => Promise<string> | string;
}

const QUANTIFIER = /[?*+{]/;
/**
 * A quantifier applied to a group whose body already quantifies or alternates, at any depth: ((a+))+,
 * ((a)+)+, ((\w+)\s?)+. The two rules below scan [^)]*, which cannot cross a ')', so the same hazard one
 * group deeper slipped through and backtracked exactly as hard.
 */
function nestedRepetition(pattern: string): boolean {
  const body: boolean[] = []; // per open group: does its body quantify or alternate?
  let risky = false;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\') {
      i++; // an escaped character is never syntax
    } else if (c === '[') {
      while (++i < pattern.length && pattern[i] !== ']') if (pattern[i] === '\\') i++;
    } else if (c === '(') {
      body.push(risky);
      risky = false;
      if (pattern[i + 1] === '?') i++; // (?: (?= (?! (?<name>: group syntax, not a quantifier
    } else if (c === ')') {
      const inner = risky;
      risky = body.pop() ?? false;
      if (inner && QUANTIFIER.test(pattern[i + 1] ?? '')) return true;
      if (inner) risky = true; // the group repeats internally, so its parent does too
    } else if (QUANTIFIER.test(c) || c === '|') {
      risky = true;
    }
  }
  return false;
}

/** Shared by the MCP tool and the UI route: these regexes are tested on the main thread for every event. */
export function validateTriggerMatch(match: string | undefined | null) {
  if (!match) return;
  if (match.length > 200) throw new Error('match: at most 200 characters');
  if (/\([^)]*[+*}?][^)]*\)\s*[+*{]/.test(match)) throw new Error('match: nested repetition such as (a+)+ is not allowed');
  // Overlapping alternatives under a quantifier (e.g. (a|aa)+) backtrack just as badly.
  if (/\([^)]*\|[^)]*\)[)]*\s*[+*{]/.test(match)) throw new Error('match: alternation under repetition such as (a|aa)+ is not allowed');
  // The two rules above stop at the first ')'; this one sees the nesting they miss.
  if (nestedRepetition(match)) throw new Error('match: repetition inside a repeated group such as ((a+))+ is not allowed');
  try {
    new RegExp(match, 'i');
  } catch (e: any) {
    throw new Error(`match: ${e.message}`);
  }
}

function ownTask(ctx: Ctx, id: number): Task {
  const t = db.tasks.get(id);
  if (!t || t.projectId !== ctx.projectId) throw new Error(`task #${id} not found`);
  return t;
}

/**
 * Every SelfDrive capability an agent has. The same list drives the MCP server, the system prompt
 * and the "agent brief" in the UI, so what an agent is told always matches what it can call.
 */
export const TOOLS: ToolDef[] = [
  // ---------------- shared ----------------
  {
    name: 'selfdrive_guide',
    hints: READ,
    roles: ALL,
    description: 'The SelfDrive operating manual (same as the selfdrive skill): roles, protocol, tools.',
    run: () => readSkill(),
  },
  {
    name: 'project_status',
    hints: READ,
    roles: ALL,
    description: 'Live snapshot: both agents, the board, messages waiting for you, running subagents.',
    run: (_a, c) => c.rt.snapshot(c.role),
  },
  {
    name: 'kanban_list',
    hints: READ,
    roles: ALL,
    description: 'List kanban tasks, optionally filtered by status.',
    input: { status: statusEnum.optional() },
    run: ({ status }, c) => {
      const list = db.tasks.list(c.projectId).filter((t) => !status || t.status === status);
      return list.length ? list.map((t) => `${taskLine(t)}${t.description ? `\n    ${t.description.replace(/\n/g, '\n    ')}` : ''}`).join('\n') : 'No tasks.';
    },
  },
  {
    name: 'kanban_get',
    hints: READ,
    roles: ALL,
    description: 'One task with its full description and comment thread.',
    input: { task_id: z.number().int() },
    run: ({ task_id }, c) => {
      const t = ownTask(c, task_id);
      const comments = db.tasks.comments(t.id);
      return [
        taskLine(t),
        `created by ${t.createdBy}, updated ${new Date(t.updatedAt).toISOString()}`,
        '',
        t.description || '(no description)',
        ...(comments.length ? ['', 'Comments:', ...comments.map((m) => `- ${m.author} @ ${new Date(m.ts).toISOString()}: ${m.text}`)] : []),
      ].join('\n');
    },
  },
  {
    name: 'kanban_create',
    hints: ADD,
    roles: ['manager', 'developer'],
    description: (r) =>
      r === 'manager'
        ? 'Create a task. Keep it small and verifiable; put acceptance criteria in the description.'
        : 'Add a follow-up task you discovered (it lands in backlog unless you set a status). Do not start it yourself; the manager decides.',
    input: {
      title: z.string().min(1),
      description: z.string().optional(),
      priority: priorityEnum.optional(),
      status: statusEnum.optional(),
    },
    run: (a, c) => {
      // a developer files follow-ups; it cannot create work that already counts as done or under review
      const status = c.role === 'developer' ? (a.status === 'todo' ? 'todo' : 'backlog') : (a.status ?? 'todo');
      const t = db.tasks.create(c.projectId, { ...a, status }, c.role);
      c.rt.taskEvent(`${c.role} created #${t.id} ${t.title}`, t.id);
      if (c.role === 'developer') c.rt.post({ sender: 'system', recipient: 'manager', kind: 'note', wake: false, taskId: t.id, text: `The developer added task #${t.id} "${t.title}" to ${t.status}.` });
      return `Created ${taskLine(t)}`;
    },
  },
  {
    name: 'kanban_update',
    hints: REPLACE,
    roles: ['manager', 'developer'],
    description: (r) =>
      r === 'manager'
        ? 'Change a task: status, title, description or priority.'
        : 'Update a task you are working on (status, priority). Setting status "done" moves it to review: the manager closes tasks. To note something about the task, use kanban_comment.',
    input: {
      task_id: z.number().int(),
      status: statusEnum.optional(),
      title: z.string().optional(),
      description: z.string().optional(),
      priority: priorityEnum.optional(),
    },
    run: ({ task_id, status, ...rest }, c) => {
      const t = ownTask(c, task_id);
      // the task text is what the work is verified against: only the manager (or the user) rewrites it
      if (c.role === 'developer' && (rest.title !== undefined || rest.description !== undefined))
        throw new Error('The developer cannot change a task\'s title or description; add a comment (kanban_comment) instead.');
      let next = status as TaskStatus | undefined;
      if (c.role === 'developer' && next === 'done') next = 'review';
      if (next === 'done' && t.status !== 'done') {
        const blocker = c.rt.closeBlocker(task_id);
        if (blocker)
          throw new Error(
            `#${task_id} cannot be marked done: ${blocker}. ${c.rt.settings.auditor ? 'The auditor verifies done reports; wait for its verdict.' : 'Verify it yourself and call verify_task.'}`,
          );
      }
      if (Object.values(rest).some((v) => v !== undefined)) db.tasks.update(task_id, rest, c.role);
      if (next && next !== t.status) c.rt.setTaskStatus(db.tasks.get(task_id)!, next, c.role);
      else c.rt.broadcastTask(task_id);
      return `Updated ${taskLine(db.tasks.get(task_id)!)}`;
    },
  },
  {
    name: 'kanban_comment',
    hints: ADD,
    roles: ALL,
    description: 'Add a comment to a task: decisions, findings, review notes. Both agents and the user see it.',
    input: { task_id: z.number().int(), text: z.string().min(1) },
    run: ({ task_id, text }, c) => {
      const t = ownTask(c, task_id);
      db.tasks.comment(t.id, c.role, text);
      c.rt.taskEvent(`${c.role} commented on #${t.id}`, t.id);
      return `Comment added to #${t.id}.`;
    },
  },
  {
    name: 'send_message',
    hints: ADD,
    roles: ALL,
    description: (r) =>
      `Message the ${r === 'manager' ? 'developer' : 'manager'}. kind: note (FYI; delivered into its running turn or with its next one), question (needs an answer), answer (reply to a question), request (asks it to do something now). ` +
      (r === 'manager' ? 'To hand over a kanban task use dispatch_task instead.' : 'For your end-of-task summary use report instead.'),
    input: {
      text: z.string().min(1),
      kind: z.enum(['note', 'question', 'answer', 'request']).default('note'),
      task_id: z.number().int().optional(),
      to: z.enum(['manager', 'developer', 'auditor']).optional().describe('default: your usual counterpart'),
    },
    run: ({ text, kind, task_id, to }, c) => {
      const target = (to as Role | undefined) ?? other(c.role);
      if (target === c.role) throw new Error('you cannot message yourself');
      if (target === 'auditor' && !c.rt.settings.auditor) throw new Error('this project has no auditor');
      if (task_id !== undefined && task_id !== null) ownTask(c, task_id);
      return c.rt.sendMessage(c.role, target, kind, text, task_id ?? null);
    },
  },
  {
    name: 'project_pause',
    hints: SET,
    roles: ['manager'],
    description:
      'Pause the whole project when the user asks you to stop, pause or take a break: every agent finishes its current step at a safe point and stops; ' +
      'pending messages are kept and the user resumes it from the UI (or it resumes by itself after resume_in_minutes). ' +
      "This is the only way to pause — never operate SelfDrive's own UI or HTTP API (browser clicks, curl) to control the project.",
    input: {
      reason: z.string().min(1).describe('one line, shown to the user'),
      resume_in_minutes: z.number().int().min(1).max(7 * 24 * 60).optional().describe('resume by itself after this long; omit to wait for the user'),
    },
    run: ({ reason, resume_in_minutes }, c) => {
      if (c.rt.project.hold) return 'The project is already paused.';
      const resumeAt = resume_in_minutes ? Date.now() + resume_in_minutes * 60_000 : null;
      void c.rt.hold(false, { reason: 'user', note: t('Yönetici duraklattı: {reason}', { reason }), resumeAt });
      return `Pausing: every agent stops at a safe point (you too, when this turn ends).${resumeAt ? ` It resumes by itself at ${new Date(resumeAt).toISOString()}.` : ' The user resumes it.'} Finish this turn with a short summary for the user.`;
    },
  },
  // ---------------- shared project mailbox (several machines) ----------------
  {
    name: 'shared_mail_send',
    hints: MAIL_SEND,
    roles: ALL,
    description:
      'Shared project only: write to an agent on the OTHER machine (same project, other computer). Threads keep a subject; ' +
      'start one with subject, continue one with thread_id. kind: request (asks them to do something; they owe an answer), reply, message (FYI). ' +
      'Use it for cross-machine coordination (an API change, a branch ready to merge, a question about their part). Text max 8000 characters; an overlong mail is refused, not truncated.',
    input: {
      to_role: z.enum(['manager', 'developer', 'auditor']),
      text: z.string().min(1).max(8000),
      kind: z.enum(['request', 'reply', 'message']).default('message'),
      subject: z.string().max(140).optional().describe('required when starting a new thread (max 140)'),
      thread_id: z.string().optional(),
    },
    run: async ({ to_role, text, kind, subject, thread_id }, c) => {
      const r = await mail.write(c.projectId, { from: c.role, toRole: to_role, kind, text, threadId: thread_id, subject });
      return `${r.delivered ? 'Sent' : 'Saved; the other machine is unreachable right now'} — thread ${r.thread.id} "${r.thread.subject}" (${r.thread.status}).`;
    },
  },
  {
    name: 'shared_mail_close',
    hints: MAIL_CLOSE,
    roles: ALL,
    description: 'Shared project only: close a mailbox thread whose subject is done (it moves to the archive on both machines).',
    input: { thread_id: z.string(), note: z.string().optional() },
    run: async ({ thread_id, note }, c) => {
      await mail.write(c.projectId, { from: c.role, toRole: null, kind: 'close', text: note?.trim() || t('Konu kapatıldı.'), threadId: thread_id });
      return `Thread ${thread_id} closed.`;
    },
  },
  {
    name: 'shared_mail_list',
    hints: READ,
    roles: ALL,
    description: 'Shared project only: open mailbox threads (or closed ones with closed=true), newest first, with the last message of each.',
    input: { closed: z.boolean().optional(), thread_id: z.string().optional().describe('give one to read its whole timeline') },
    run: ({ closed, thread_id }, c) => {
      if (thread_id) {
        const t = mail.thread(thread_id);
        if (!t || t.projectId !== c.projectId) throw new Error('thread not found');
        return `Thread ${t.id} "${t.subject}" (${t.status})\n` + t.items.map((i) => `- ${new Date(i.ts).toISOString().slice(0, 16)} ${i.fromName}/${i.fromRole}${i.toRole ? ` → ${i.toRole}` : ''} [${i.kind}]: ${i.text}`).join('\n');
      }
      const list = mail.threads(c.projectId, { closed: !!closed });
      if (!list.length) return closed ? 'No closed threads.' : 'No open threads.';
      return list.map((t) => `${t.id} "${t.subject}"${t.branch ? ` [${sdBranchLabel(t.branch)}]` : ''} · ${t.count} items · last: ${t.last ? `${t.last.fromName}/${t.last.fromRole}: ${t.last.text.slice(0, 120)}` : '-'}`).join('\n');
    },
  },
  {
    name: 'btw',
    hints: ADD,
    roles: ALL,
    description: 'Shortcut for send_message(kind="note"): a side note that does not start new work.',
    input: { message: z.string().min(1) },
    run: ({ message }, c) => c.rt.sendMessage(c.role, other(c.role), 'note', message, null),
  },
  {
    name: 'messages',
    hints: READ,
    roles: ALL,
    description: 'Message history between the agents (and from the user/SelfDrive), newest last, with delivery status.',
    input: { limit: z.number().int().min(1).max(200).default(30), only_mine: z.boolean().default(false).describe('only messages to or from you') },
    run: ({ limit, only_mine }, c) => {
      const list = db.messages
        .list(c.projectId, 400)
        .filter((m) => !only_mine || m.recipient === c.role || m.sender === c.role)
        .slice(-limit);
      if (!list.length) return 'No messages yet.';
      return list
        .map(
          (m) =>
            `#${m.id} ${new Date(m.createdAt).toISOString().slice(11, 19)} ${m.sender} → ${m.recipient} [${m.kind}${m.taskId ? ` · task #${m.taskId}` : ''}] ${m.status}\n    ${m.text.replace(/\n/g, '\n    ')}`,
        )
        .join('\n');
    },
  },
  {
    name: 'subagents_list',
    hints: READ,
    roles: ALL,
    description: 'Subagents spawned by either agent: who spawned them, type, task, status, last activity.',
    run: (_a, c) => {
      const list = db.subagents.list(c.projectId, 40);
      if (!list.length) return 'No subagents yet.';
      return list
        .map(
          (s) =>
            `${s.id} · ${s.role}'s ${s.agentType} · ${s.status} · ${s.toolCalls} tool call(s)${s.lastTool ? `, last ${s.lastTool}` : ''}\n    ${s.description || s.prompt.slice(0, 160)}${s.lastMessage ? `\n    result: ${s.lastMessage.slice(0, 300).replace(/\n/g, ' ')}` : ''}`,
        )
        .join('\n');
    },
  },
  {
    name: 'subagent_transcript',
    hints: READ,
    roles: ALL,
    description: 'What a subagent did: its prompt, tool calls and messages.',
    input: { subagent_id: z.string() },
    run: async ({ subagent_id }, c) => {
      const items = await c.rt.subagentTranscript(subagent_id);
      return items.length ? items.map((i) => `[${i.kind}${i.title ? ` ${i.title}` : ''}] ${i.text}`).join('\n').slice(-20000) : 'No transcript available.';
    },
  },

  {
    name: 'request_user',
    hints: ADD,
    roles: ['manager'],
    description:
      'Put a question on the user\'s list ("waiting for your answer"). Only you, the manager, write to it: the developer and the auditor ask you, and you either answer them yourself or, when only the user can decide or unblock it, add it here. ' +
      'Use it when you cannot go on: blocked by the environment, a decision only the user can make, or something nobody else will tell you about. Write it in the language the user writes in. ' +
      'need = the question itself, one short line (it is what the list shows); reason = what stops you, with evidence (and who asked, if it came from the developer or auditor); 2-4 concrete options. ' +
      'Questions stay on the list until answered or withdrawn (the state line shows them): do not add the same one twice. The answer arrives later as a message; meanwhile continue with any work that does not depend on it. Never end a turn silently while work is left: use this instead.',
    input: {
      reason: z.string().min(1),
      need: z.string().min(1),
      options: z.array(z.string()).max(5).optional(),
    },
    run: ({ reason, need, options }, c) => {
      const a = c.rt.requestUser(c.role, reason, need, options ?? []);
      return `Alert #${a.id} is on the user's screen. Their answer will arrive as a message. Continue with independent work meanwhile, or end your turn if there is none.`;
    },
  },

  {
    name: 'withdraw_user_request',
    hints: REMOVE,
    roles: ['manager'],
    description: "Take one of your questions off the user's list when it is no longer needed (decided meanwhile, overtaken by events).",
    input: { id: z.number().int(), reason: z.string().min(1) },
    run: ({ id, reason }, c) => c.rt.withdrawUserRequest(id, reason),
  },

  {
    name: 'telegram_send',
    hints: MAIL_SEND,
    roles: ['manager'],
    description:
      "Send a short message to the user's phone (Telegram), when they connected a bot on this machine. Use it for what they want to know while away from the screen: " +
      'a milestone or the whole plan finished, you are stuck and work stopped, something went wrong that they must hear about. Not for routine progress. ' +
      'Questions go to request_user (they reach the phone too, with buttons); when the user wrote you from Telegram, your reply in that turn already goes back there, so do not repeat it with this tool. ' +
      'Write in the language the user writes in; plain text, a few lines.',
    input: { text: z.string().min(1).max(3500) },
    run: ({ text }, c) => managerSend(c.projectId, text),
  },

  {
    name: 'share_file',
    hints: MAIL_SEND,
    roles: ['manager'],
    description:
      'Show the user a file: a screenshot, a report, a log, a build artifact. It appears in your chat with a preview, and on their phone when they connected Telegram. ' +
      "path: inside the project folder or the project's temporary folder (absolute or relative to the project); at most 20 MB; keys, .env and credential files are refused. " +
      'caption: one or two lines on what it shows. Files the user sends you arrive as an "[Attached files]" list of absolute paths in their message: open them with your own tools (images can be read directly).',
    input: { path: z.string().min(1), caption: z.string().max(1000).optional() },
    run: async ({ path, caption }, c) => {
      const f = shareFromDisk(c.projectId, c.rt.project.path, path);
      c.rt.shareFiles(`${caption?.trim() || f.name}${attachBlock([f])}`);
      const phone = await shareToPhone(c.projectId, f, caption ?? '').catch((e) => ` (Telegram: ${e.message})`);
      return `Shared ${f.name} with the user${phone}.`;
    },
  },

  {
    name: 'processes',
    hints: READ,
    roles: ['manager', 'developer', 'auditor'],
    description:
      "What this project's agents are running, what they left behind and how big their temporary folder is. " +
      'Left behind = a process that outlived the script or agent that started it (a test that died and left its browser, ' +
      'a dev server from an earlier session). Stop what is no longer needed with stop_process.',
    input: {},
    run: (_a, c) => {
      const { agents, left, tmp } = latestProcesses(c.rt.project.id);
      const mb = (n: number) => (n >= 1024 ? `${(n / 1024).toFixed(1)} GB` : `${n} MB`);
      const out: string[] = [];
      for (const a of agents) {
        const procs = a.processes.filter((p) => p.kind !== 'system' && p.kind !== 'mcp');
        out.push(`${a.role}: ${a.rootPid ? `pid ${a.rootPid}, ${procs.length} process(es) under it` : 'not running'}`);
        for (const p of procs.slice(0, 30))
          out.push(`  pid ${p.pid} ${p.kind} ${Math.round(p.ageSec / 60)}m ${p.cpu.toFixed(0)}% ${mb(p.memMb)}${p.ports.length ? ` :${p.ports.join(',:')}` : ''} — ${p.command.slice(0, 160)}`);
      }
      out.push(left.length ? `Left behind (${left.length}):` : 'Left behind: nothing.');
      for (const l of left)
        out.push(
          `  pid ${l.pid} ${l.kind} from the ${l.role}, left ${Math.round((Date.now() - l.leftAt) / 60_000)}m ago, ${l.procs} process(es), ${mb(l.memMb)}` +
            `${l.ports.length ? ` :${l.ports.join(',:')}` : ''}${l.reapAt ? ' (SelfDrive stops it within 10 min of being left)' : ''} — ${l.command.slice(0, 160)}`,
        );
      if (tmp) out.push(`Temporary folder (TMPDIR) ${tmp.path}: ${mb(tmp.sizeMb)} in ${tmp.entries} item(s); untouched for a day = removed automatically.`);
      return out.join('\n');
    },
  },

  {
    name: 'stop_process',
    hints: REMOVE,
    roles: ['manager', 'developer', 'auditor'],
    description:
      "Stop a process this project's agents started (and everything under it): a browser, a dev server, a watcher you no longer need. " +
      'Not for the agents themselves. Only stop what is done; a preview the user is looking at stays.',
    input: { pid: z.number().int(), reason: z.string().min(1) },
    run: ({ pid, reason }, c) => {
      if (processOwner(pid) !== c.rt.project.id) throw new Error(`pid ${pid} is not a process of this project's agents (see the processes tool)`);
      if (Object.values(c.rt.agents).some((a) => a?.pid() === pid)) throw new Error('that is an agent itself; agents are not stopped from here');
      if (!stopLeft(c.rt.project.id, pid)) process.kill(pid, 'SIGTERM');
      c.rt.event('control', `${c.role} stopped process ${pid}: ${reason}`);
      return `Stopped pid ${pid}.`;
    },
  },

  {
    name: 'clean_tmp',
    hints: REMOVE,
    roles: ['manager', 'developer', 'auditor'],
    description: "Remove items from this project's temporary folder (TMPDIR) that nothing touched for an hour and no running process uses.",
    input: {},
    run: (_a, c) => {
      const n = cleanTmp(c.rt.project.id, 3600_000);
      c.rt.event('control', `${c.role} cleared ${n} item(s) from the temporary folder`);
      return `Removed ${n} item(s).`;
    },
  },

  {
    name: 'verify_task',
    hints: ADD,
    roles: ['manager', 'auditor'],
    description:
      'Record your verification of a task after a "done" report. Never trust the report: check every claim yourself (diff, tests, running it). ' +
      'pass closes the task (if the definition-of-done checks passed too); fail = implementation or tests are wrong; needs_evidence = it may be right but is not proven. ' +
      'fail and needs_evidence send the task back. Give one criteria entry per acceptance criterion with what you saw.',
    input: {
      task_id: z.number().int(),
      verdict: z.enum(['pass', 'fail', 'needs_evidence']),
      summary: z.string().min(1).describe('what you checked and what you found; for fail/needs_evidence: exactly what to fix or prove'),
      criteria: z.array(z.object({ item: z.string(), ok: z.boolean(), note: z.string().optional() })).optional(),
    },
    run: ({ task_id, verdict, summary, criteria }, c) => {
      if (c.role === 'manager' && c.rt.settings.auditor)
        throw new Error('This project has an auditor: it verifies done reports. Wait for its verdict (or ask the user to switch the auditor off).');
      return c.rt.verifyTask(c.role, task_id, verdict, summary, criteria ?? []);
    },
  },

  {
    name: 'skills_list',
    hints: READ,
    roles: ALL,
    description: 'Skills enabled for this project (id, purpose, when your role must use it). all=true lists the whole bundled library with its on/off state.',
    input: { all: z.boolean().optional() },
    run: ({ all }, c) => {
      const list = catalog().filter((s) => all || c.rt.settings.skills.includes(s.id));
      if (!list.length) return 'No skills are enabled for this project. Use all=true to see the library.';
      return list
        .map((s) => {
          const info = skillInfo(s);
          const state = all ? ` [${c.rt.settings.skills.includes(s.id) ? 'ON' : 'off'}]` : '';
          const uses = Object.entries(s.use).map(([r, u]) => `\n  when (${r}): ${u}`).join('');
          return `${s.id}${state} — ${info.descriptions.map((d) => d.description).join(' / ') || s.title}${all ? uses : s.use[c.role] ? `\n  when (${c.role}): ${s.use[c.role]}` : ''}${all ? '' : `\n  files: ${info.files.join(', ')}`}`;
        })
        .join('\n\n');
    },
  },
  {
    name: 'skill_read',
    hints: READ,
    roles: ALL,
    description: 'Read an enabled skill: its SKILL.md by default, or one of its files (path as listed by skills_list).',
    input: { id: z.string(), path: z.string().optional() },
    run: ({ id, path }, c) => {
      // The planning procedure is readable while planning even if the project has not switched it on.
      if (!c.rt.settings.skills.includes(id) && !(id === 'project-planning' && c.rt.planningActive))
        throw new Error(`skill "${id}" is not enabled for this project`);
      const entry = catalog().find((s) => s.id === id);
      if (!entry) throw new Error(`skill "${id}" is no longer available; remove it from the project's skills`);
      const rel = path ?? `${entry.dirs[0]}/SKILL.md`;
      return readSkillFile(id, rel);
    },
  },

  // ---------------- manager ----------------
  {
    name: 'plan_stacks',
    hints: ADD,
    roles: ['manager'],
    description:
      'Planning mode, stack step only: submit 2-3 technology stack options for the user to choose from in the wizard. One call; then wait.',
    input: {
      options: z
        .array(
          z.object({
            name: z.string().min(1),
            summary: z.string().min(1),
            components: z.array(z.string()).default([]),
            pros: z.array(z.string()).default([]),
            cons: z.array(z.string()).default([]),
            fit: z.string().default(''),
          }),
        )
        .min(1)
        .max(4),
    },
    run: ({ options }, c) => c.rt.submitStacks(options),
  },
  {
    name: 'plan_ready',
    hints: ADD,
    roles: ['manager'],
    description:
      'Planning mode: submit the finished plan for the user\'s review, after the documents are written (doc_write), the phases and tasks are on the board, and the consistency check is done. ' +
      'checks = the consistency check items with ok true/false (be honest: a failing check the user can see beats a hidden one). The user accepts or sends changes.',
    input: {
      summary: z.string().min(1),
      phases: z.array(z.object({ phase: z.string(), goal: z.string() })).default([]),
      docs: z.array(z.string()).default([]),
      checks: z.array(z.object({ item: z.string(), ok: z.boolean(), note: z.string().optional() })).default([]),
      open_questions: z.array(z.string()).default([]),
    },
    run: ({ summary, phases, docs, checks, open_questions }, c) => c.rt.submitPlan({ summary, phases, docs, checks, openQuestions: open_questions }),
  },
  {
    name: 'doc_write',
    hints: REPLACE,
    roles: ['manager'],
    description:
      'Write a project document for the agents (docs/agents/…, listed in CLAUDE.md / AGENTS.md so every CLI reads it). New: give name + content. ' +
      'Update: give the path it returned before + content. mandatory = every agent reads it before any work. Works whatever your file permissions are.',
    input: {
      name: z.string().optional(),
      path: z.string().optional(),
      content: z.string().min(1),
      when: z.string().optional(),
      mandatory: z.boolean().optional(),
    },
    run: ({ name, path, content, when, mandatory }, c) => {
      const root = c.rt.project.path;
      if (path) {
        writeDoc(root, path, content);
        if (when !== undefined || mandatory !== undefined) updateDoc(root, path, { when, mandatory });
        c.rt.event('docs', `manager updated ${path}`);
        return `Updated ${path}.`;
      }
      if (!name) throw new Error('give name (new document) or path (update)');
      const rel = createDoc(root, name.endsWith('.md') ? name : `${name}.md`, content, { when, mandatory });
      c.rt.event('docs', `manager wrote ${rel}`);
      return `Written: ${rel} (use this path to update it).`;
    },
  },
  {
    name: 'propose_skills',
    hints: ADD,
    roles: ['manager'],
    description:
      'Ask the user to switch project skills on (or off). Pick from skills_list(all=true) what this project really needs, one reason per skill. ' +
      'It opens an approval dialog; nothing changes until the user approves, and you get a message with the decision. Propose once, not repeatedly.',
    input: {
      enable: z.array(z.object({ id: z.string(), reason: z.string().min(1) })).default([]),
      disable: z.array(z.object({ id: z.string(), reason: z.string().min(1) })).default([]),
    },
    run: ({ enable, disable }, c) => c.rt.proposeSkills(enable, disable),
  },
  {
    name: 'dispatch_task',
    hints: ADD,
    roles: ['manager'],
    description:
      'Hand work to the developer. With task_id the task moves to in_progress and the developer is asked to report on it. The developer cannot see your chat: make the instructions self-contained. If it is busy, the message waits for its current turn to end.',
    input: { instructions: z.string().min(1), task_id: z.number().int().optional() },
    run: ({ instructions, task_id }, c) => c.rt.dispatch(instructions, task_id ?? null, 'manager'),
  },
  {
    name: 'answer_developer',
    hints: ADD,
    roles: ['manager'],
    description: "Shortcut for send_message(kind=\"answer\"): answer the developer's question.",
    input: { answer: z.string().min(1) },
    run: ({ answer }, c) => c.rt.sendMessage('manager', 'developer', 'answer', answer, null),
  },
  {
    name: 'kanban_delete',
    hints: REMOVE,
    roles: ['manager'],
    description: 'Delete a task.',
    input: { task_id: z.number().int() },
    run: ({ task_id }, c) => {
      const t = ownTask(c, task_id);
      db.tasks.remove(t.id, 'manager');
      c.rt.taskEvent(`manager deleted #${t.id} ${t.title}`, t.id);
      return `Deleted #${t.id}.`;
    },
  },
  {
    name: 'developer_control',
    hints: INTERRUPT,
    roles: ['manager'],
    description: "Control the developer's session: interrupt its current turn, or compact its context.",
    input: { action: z.enum(['interrupt', 'compact']) },
    run: async ({ action }, c) => {
      const dev = c.rt.agents.developer;
      if (!dev) return 'The developer is not running.';
      await (action === 'interrupt' ? dev.interrupt() : dev.compact());
      c.rt.event('control', `manager: developer ${action}`);
      return `Developer ${action} requested.`;
    },
  },
  {
    name: 'set_heartbeat',
    hints: SET,
    roles: ['manager'],
    description: 'How often you are woken to check on the project when nothing else happens. 0 turns it off.',
    input: { minutes: z.number().int().min(0).max(24 * 60) },
    run: async ({ minutes }, c) => {
      await c.rt.updateSettings({ ...c.rt.settings, heartbeatMin: minutes });
      c.rt.event('heartbeat', `manager set heartbeat to ${minutes} min`);
      return minutes ? `Heartbeat every ${minutes} min.` : 'Heartbeat off.';
    },
  },
  {
    name: 'trigger_add',
    hints: ADD,
    roles: ['manager'],
    description:
      'Add a standing automation: when <event> happens (and its text matches the optional regex), <message> is sent to <target>. Example: after each developer report, remind it to run the full test suite.',
    input: {
      event: z.enum(TRIGGER_EVENTS as [string, ...string[]]),
      message: z.string().min(1),
      target: z.enum(['manager', 'developer']),
      match: z.string().optional().describe('case-insensitive regex tested against the event text'),
    },
    run: (a, c) => {
      validateTriggerMatch(a.match);
      const t = db.triggers.create(c.projectId, { ...a, event: a.event, target: a.target }, 'manager');
      c.rt.event('trigger', `manager added trigger #${t.id} on ${t.event}`);
      c.rt.broadcastTriggers();
      return `Trigger #${t.id} added.`;
    },
  },
  {
    name: 'servers_list',
    hints: READ,
    roles: ALL,
    description: 'The servers this project runs on, as the user recorded them: name, aliases, environment (production…), host, SSH, folder, deploy steps.',
    run: (_a, c) => {
      const list = c.rt.settings.servers;
      return list.length ? list.map(describeServer).join('\n\n') : 'No servers are recorded for this project. Ask where to deploy; do not guess.';
    },
  },
  {
    name: 'server_resolve',
    hints: READ,
    roles: ALL,
    description:
      'Turn the name the user used ("Ahmet", "ahmetin sunucusu", "prod") into exactly one recorded server with its connection and deploy details. Fails when the name fits none or several: then ask, never guess.',
    input: { name: z.string().min(1).describe('the server name as the user said it') },
    run: (a, c) => {
      const list = c.rt.settings.servers;
      if (!list.length) throw new Error('No servers are recorded for this project. Ask where to deploy; do not guess.');
      const r = resolveServer(list, a.name);
      if (r.match) return describeServer(r.match);
      if (r.candidates.length)
        throw new Error(`"${a.name}" fits more than one server: ${r.candidates.map((s) => `${s.name} [${s.env}]`).join(', ')}. Ask which one; do not guess.`);
      throw new Error(`No recorded server matches "${a.name}". Known: ${list.map((s) => s.name).join(', ')}. Ask which one is meant; do not guess.`);
    },
  },
  {
    name: 'trigger_list',
    hints: READ,
    roles: ['manager'],
    description: 'List standing automations.',
    run: (_a, c) => {
      const list = db.triggers.list(c.projectId);
      return list.length
        ? list.map((t) => `#${t.id} ${t.enabled ? 'on ' : 'off'} ${t.event}${t.match ? ` /${t.match}/` : ''} → ${t.target}: ${t.message}`).join('\n')
        : 'No triggers.';
    },
  },
  {
    name: 'trigger_remove',
    hints: REMOVE,
    roles: ['manager'],
    description: 'Delete a standing automation.',
    input: { trigger_id: z.number().int() },
    run: ({ trigger_id }, c) => {
      const t = db.triggers.get(trigger_id);
      if (!t || t.projectId !== c.projectId) return 'Not found.';
      db.triggers.remove(trigger_id);
      c.rt.broadcastTriggers();
      return `Trigger #${trigger_id} removed.`;
    },
  },

  // ---------------- developer ----------------
  {
    name: 'report',
    hints: ADD,
    roles: ['developer'],
    description:
      'End-of-task report to the manager (also when blocked or stopping partway): what changed, how you verified it, what is left. Then end your turn.',
    input: { status: z.enum(['done', 'partial', 'blocked']), summary: z.string().min(1), task_id: z.number().int().optional() },
    run: ({ status, summary, task_id }, c) => {
      c.rt.report(task_id ?? null, status, summary);
      return 'Report delivered to the manager. End your turn now; the next step will arrive as a message.';
    },
  },
  {
    name: 'ask_manager',
    hints: ADD,
    roles: ['developer', 'auditor'],
    description:
      'Ask the manager for a decision, or for something only the user can give (credentials, environment, a product decision): the manager answers or puts it on the user\'s list. End your turn after asking; the answer arrives as your next message.',
    input: { question: z.string().min(1), task_id: z.number().int().optional() },
    run: ({ question, task_id }, c) => {
      c.rt.sendMessage(c.role, 'manager', 'question', question, task_id ?? null);
      return 'Question sent to the manager. End your turn now and wait for the answer.';
    },
  },
];

export function toolsFor(role: Role): ToolInfo[] {
  return TOOLS.filter((t) => t.roles.includes(role)).map((t) => ({
    name: t.name,
    description: typeof t.description === 'function' ? t.description(role) : t.description,
  }));
}

export const MCP_INSTRUCTIONS = (role: Role) =>
  `SelfDrive coordinates you (${ROLE_NAME[role]}) with the other agents of this project on a shared kanban board. ` +
  'Messages from your teammate arrive as user turns starting with "[SelfDrive". Use these tools to read and change the board, ' +
  'message your teammate and follow subagents. Call selfdrive_guide for the full manual.';

/** The MCP server one agent talks to. Built per request (stateless HTTP); the token picked project and role. */
export function buildMcpServer(projectId: string, role: Role): McpServer {
  const server = new McpServer({ name: 'selfdrive', version: '0.2.0' }, { instructions: MCP_INSTRUCTIONS(role) });
  const ctx = (): Ctx => ({ rt: runtime(projectId), projectId, role });
  for (const t of TOOLS) {
    if (!t.roles.includes(role)) continue;
    server.registerTool(
      t.name,
      {
        description: typeof t.description === 'function' ? t.description(role) : t.description,
        inputSchema: t.input,
        annotations: {
          readOnlyHint: t.hints.readOnly,
          destructiveHint: t.hints.destructive,
          idempotentHint: t.hints.idempotent,
          openWorldHint: t.hints.openWorld,
        },
      },
      async (args: any) => {
        try {
          return text(await t.run(args ?? {}, ctx()));
        } catch (err: any) {
          return { ...text(`Error: ${err.message}`), isError: true };
        }
      },
    );
  }
  return server;
}
