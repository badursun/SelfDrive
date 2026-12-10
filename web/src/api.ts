import type { ClientMessage, ServerMessage } from '../../server/types.ts';
import { lang } from './i18n.tsx';

// Old token-based links: drop the ?t= from the address bar; auth is a session cookie now.
{
  const url = new URL(location.href);
  if (url.searchParams.has('t')) {
    url.searchParams.delete('t');
    history.replaceState(null, '', url.toString());
  }
  localStorage.removeItem('selfdrive.token');
}

/**
 * Which machine this screen shows: null = this one; otherwise a paired machine's id, reached through
 * this daemon at /m/<id>/… (server/mesh.ts). Login and the machine list itself always stay local.
 */
const MACHINE_KEY = 'selfdrive.machine';
export const machine: string | null = localStorage.getItem(MACHINE_KEY);
const LOCAL_ONLY = /^\/(auth|mesh)(\/|$)/;
const apiBase = (path: string) => (machine && !LOCAL_ONLY.test(path) ? `/m/${encodeURIComponent(machine)}/api` : '/api');
/** Switch the whole workspace to another machine (null = this one). */
export function switchMachine(id: string | null) {
  if (id) localStorage.setItem(MACHINE_KEY, id);
  else localStorage.removeItem(MACHINE_KEY);
  sessionStorage.setItem('selfdrive.skipSplash', '1');
  location.reload();
}

/** A request to a given machine regardless of the one on screen: null = this machine, else a paired one. */
export async function apiAt<T = any>(on: string | null, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${on ? `/m/${encodeURIComponent(on)}` : ''}/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-selfdrive': '1', 'x-selfdrive-lang': lang },
    credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  // A paired-machine screen still uses this browser's session cookie; a 401 is session loss here too.
  if (res.status === 401 && !path.startsWith('/auth/')) unauthorized.forEach((l) => l());
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

const unauthorized = new Set<() => void>();
/** Called when the session is gone (expired, password changed elsewhere, logged out). */
export function onUnauthorized(l: () => void) {
  unauthorized.add(l);
  return () => void unauthorized.delete(l);
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${apiBase(path)}${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-selfdrive': '1', 'x-selfdrive-lang': lang },
    credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/auth/')) unauthorized.forEach((l) => l());
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

/** Bytes from the API (an attachment): same headers as api(), so it works for another machine's screen too. */
export async function apiBlob(path: string): Promise<Blob> {
  const res = await fetch(`${apiBase(path)}${path}`, { headers: { 'x-selfdrive': '1', 'x-selfdrive-lang': lang }, credentials: 'same-origin' });
  if (res.status === 401) unauthorized.forEach((l) => l());
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.blob();
}

type Listener = (msg: ServerMessage) => void;
const listeners = new Set<Listener>();
const statusListeners = new Set<(up: boolean) => void>();
let ws: WebSocket | null = null;
let retry = 0;
let stopped = false;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
const clearReconnect = () => {
  if (reconnectTimer !== null) clearTimeout(reconnectTimer);
  reconnectTimer = null;
};

export function disconnect() {
  stopped = true;
  clearReconnect();
  ws?.close();
}

export function reconnect() {
  stopped = false;
  clearReconnect();
  connect();
}

export function connect() {
  if (stopped) return;
  clearReconnect();
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  if (ws && ws.readyState <= WebSocket.OPEN) return;
  const socket = new WebSocket(`${proto}://${location.host}${machine ? `/m/${encodeURIComponent(machine)}` : ''}/ws`);
  ws = socket;
  socket.onopen = () => {
    if (ws !== socket) return;
    retry = 0;
    statusListeners.forEach((l) => l(true));
  };
  socket.onmessage = (e) => {
    if (ws !== socket) return;
    const msg = JSON.parse(e.data) as ServerMessage;
    listeners.forEach((l) => l(msg));
  };
  socket.onclose = () => {
    // A close event from an old socket after an explicit reconnect is not a loss of the new connection.
    if (ws !== socket) return;
    statusListeners.forEach((l) => l(false));
    if (!stopped)
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, Math.min(5000, 500 * 2 ** retry++));
  };
}

export function onMessage(l: Listener) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

export function onConnection(l: (up: boolean) => void) {
  statusListeners.add(l);
  return () => void statusListeners.delete(l);
}

export function wsSend(msg: ClientMessage) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
