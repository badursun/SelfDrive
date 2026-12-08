import type { ReleaseView } from '../../server/releaseCheck.ts';
import { useEffect, useSyncExternalStore } from 'react';
import type {
  Evidence,
  AgentProcesses,
  LeftProc,
  ProjectTmp,
  Attention,
  AgentMessage,
  GlobalSettings,
  Subagent,
  AdapterInfo,
  AgentStatus,
  ChatItem,
  Project,
  Role,
  ServerMessage,
  Task,
  TimelineEvent,
  Trigger,
} from '../../server/types.ts';
import { api, onConnection, onMessage } from './api.ts';

export interface ProjectState {
  agents: Record<Role, AgentStatus>;
  tasks: Task[];
  chat: Record<Role, ChatItem[]>;
  events: TimelineEvent[];
  triggers: Trigger[];
  messages: AgentMessage[];
  subagents: Subagent[];
  attention: Attention[];
  processes?: AgentProcesses[];
  /** What the agents left behind (outlived the process they ran under). */
  leftBehind?: LeftProc[];
  tmp?: ProjectTmp | null;
  evidence: Evidence[];
  verifying: { taskId: number; step: string }[];
  runtime: { autoWakes: number; nextHeartbeat: number | null; pendingForManager: number; currentTask: number | null };
}

interface State {
  projects: Project[];
  byId: Record<string, ProjectState>;
  adapters: AdapterInfo[];
  global: { settings: GlobalSettings; caffeinated: boolean } | null;
  update: Extract<ServerMessage, { type: 'update' }>['state'] | null;
  release: ReleaseView | null;
  usage: Extract<ServerMessage, { type: 'usage' }>['usage'];
  watchdog: Extract<ServerMessage, { type: 'watchdog' }>['state'] | null;
  /** A daily report just became ready (banner until opened or closed). */
  reportNotice: Omit<Extract<ServerMessage, { type: 'report' }>, 'type'> | null;
}

let state: State = { projects: [], byId: {}, adapters: [], global: null, update: null, release: null, usage: [], watchdog: null, reportNotice: null };
const subs = new Set<() => void>();
const set = (fn: (s: State) => State) => {
  state = fn(state);
  subs.forEach((s) => s());
};

/** The release banner's data, from a plain GET (the WebSocket sends the same on changes). */
export const setRelease = (release: ReleaseView) => set((s) => ({ ...s, release }));

export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => sel(state),
  );
}

const patchProject = (id: string, fn: (p: ProjectState) => ProjectState) =>
  set((s) => (s.byId[id] ? { ...s, byId: { ...s.byId, [id]: fn(s.byId[id]) } } : s));

export async function loadProject(id: string) {
  const data = await api<ProjectState & { project: Project }>('GET', `/projects/${id}/state`);
  const { project: _p, ...rest } = data;
  set((s) => ({ ...s, byId: { ...s.byId, [id]: rest } }));
}

export async function loadAdapters() {
  const adapters = await api<AdapterInfo[]>('GET', '/adapters');
  set((s) => ({ ...s, adapters }));
}

function upsertChat(list: ChatItem[], item: ChatItem): ChatItem[] {
  const i = list.findIndex((x) => x.id === item.id);
  if (i < 0) return [...list, item].slice(-500);
  const next = list.slice();
  next[i] = item;
  return next;
}

function reduce(msg: ServerMessage) {
  switch (msg.type) {
    case 'projects': {
      // The server sends the project list first on every (re)connect: resync everything we missed.
      const all = resync;
      resync = false;
      set((s) => ({ ...s, projects: msg.projects }));
      for (const p of msg.projects) if (all || !state.byId[p.id]) void loadProject(p.id).catch(() => {});
      break;
    }
    case 'agent':
      patchProject(msg.projectId, (p) => ({ ...p, agents: { ...p.agents, [msg.status.role]: msg.status } }));
      break;
    case 'tasks':
      patchProject(msg.projectId, (p) => ({ ...p, tasks: msg.tasks }));
      break;
    case 'task':
      // one task changed: replace it in place (or add it), keep the rest of the array
      patchProject(msg.projectId, (p) => {
        const i = p.tasks.findIndex((t) => t.id === msg.task.id);
        if (i < 0) return { ...p, tasks: [...p.tasks, msg.task] };
        const tasks = p.tasks.slice();
        tasks[i] = msg.task;
        return { ...p, tasks };
      });
      break;
    case 'task-removed':
      patchProject(msg.projectId, (p) => ({ ...p, tasks: p.tasks.filter((t) => t.id !== msg.id) }));
      break;
    case 'triggers':
      patchProject(msg.projectId, (p) => ({ ...p, triggers: msg.triggers }));
      break;
    case 'event':
      patchProject(msg.projectId, (p) => ({ ...p, events: [...p.events, msg.event].slice(-400) }));
      break;
    case 'runtime':
      patchProject(msg.projectId, (p) => ({
        ...p,
        runtime: { autoWakes: msg.autoWakes, nextHeartbeat: msg.nextHeartbeat, pendingForManager: msg.pendingForManager, currentTask: msg.currentTask },
      }));
      break;
    case 'chat':
      patchProject(msg.projectId, (p) => ({
        ...p,
        chat: { ...p.chat, [msg.item.role]: upsertChat(p.chat[msg.item.role] ?? [], msg.item) },
      }));
      break;
    case 'message':
      patchProject(msg.projectId, (p) => {
        const i = p.messages.findIndex((m) => m.id === msg.message.id);
        const messages = i < 0 ? [...p.messages, msg.message].slice(-400) : p.messages.map((m, j) => (j === i ? msg.message : m));
        return { ...p, messages };
      });
      break;
    case 'subagent':
      patchProject(msg.projectId, (p) => {
        const i = p.subagents.findIndex((x) => x.id === msg.subagent.id);
        const subagents = i < 0 ? [...p.subagents, msg.subagent] : p.subagents.map((x, j) => (j === i ? msg.subagent : x));
        return { ...p, subagents };
      });
      break;
    case 'evidence':
      patchProject(msg.projectId, (p) => ({ ...p, evidence: [...(p.evidence ?? []), msg.evidence].slice(-600) }));
      break;
    case 'verifying':
      patchProject(msg.projectId, (p) => {
        const rest = (p.verifying ?? []).filter((v) => v.taskId !== msg.taskId);
        return { ...p, verifying: msg.step ? [...rest, { taskId: msg.taskId, step: msg.step }] : rest };
      });
      break;
    case 'processes':
      patchProject(msg.projectId, (p) => ({ ...p, processes: msg.agents, leftBehind: msg.left ?? [], tmp: msg.tmp ?? p.tmp ?? null }));
      break;
    case 'attention':
      patchProject(msg.projectId, (p) => {
        const rest = (p.attention ?? []).filter((a) => a.id !== msg.attention.id);
        return { ...p, attention: msg.attention.status === 'open' ? [...rest, msg.attention] : rest };
      });
      break;
    case 'report':
      set((s) => ({ ...s, reportNotice: { projectId: msg.projectId, id: msg.id, title: msg.title, summary: msg.summary } }));
      if ('Notification' in window && Notification.permission === 'granted') new Notification(msg.title, { body: msg.summary });
      break;
    case 'watchdog':
      set((s) => ({ ...s, watchdog: msg.state }));
      break;
    case 'usage':
      set((s) => ({ ...s, usage: msg.usage }));
      break;
    case 'tools':
      // an agent CLI was installed or removed on this machine: refresh what the agent pickers offer
      if (msg.state !== 'running') void loadAdapters().catch(() => {});
      break;
    case 'update':
      set((s) => ({ ...s, update: msg.state }));
      break;
    case 'release':
      set((s) => ({ ...s, release: msg.view as ReleaseView }));
      break;
    case 'global':
      set((s) => ({ ...s, global: { settings: msg.settings, caffeinated: msg.caffeinated } }));
      break;
    case 'chat-delta':
      patchProject(msg.projectId, (p) => {
        const list = p.chat[msg.role] ?? [];
        const cur = list.find((x) => x.id === msg.itemId);
        const item: ChatItem = cur
          ? { ...cur, text: cur.text + msg.delta }
          : { id: msg.itemId, role: msg.role, kind: 'agent', text: msg.delta, status: 'running', ts: Date.now() };
        return { ...p, chat: { ...p.chat, [msg.role]: upsertChat(list, item) } };
      });
      break;
  }
}

let resync = false;

export function useServerSync() {
  useEffect(() => onMessage(reduce), []);
  useEffect(
    () =>
      onConnection((up) => {
        if (up) resync = true;
      }),
    [],
  );
}


export const clearReportNotice = () => set((s) => ({ ...s, reportNotice: null }));
