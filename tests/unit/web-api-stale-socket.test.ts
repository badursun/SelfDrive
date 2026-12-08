import assert from 'node:assert/strict';
import { test } from 'node:test';

// api.ts runs browser setup at import time, so this file owns its globals, timers and fetch stub.
const storage = () => {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
  };
};

const originals = new Map<string, PropertyDescriptor | undefined>();
const globals: Record<string, unknown> = {
  location: { href: 'http://127.0.0.1:5317/', protocol: 'http:', host: '127.0.0.1:5317' },
  history: { replaceState() {} },
  localStorage: storage(),
  sessionStorage: storage(),
  navigator: { languages: ['en-US'], language: 'en-US' },
  document: { documentElement: { lang: '' } },
};
for (const [key, value] of Object.entries(globals)) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const originalFetch = globalThis.fetch;
const originalSetTimeout = globalThis.setTimeout;
const originalClearTimeout = globalThis.clearTimeout;
globalThis.fetch = (async () => ({ status: 200, ok: true, json: async () => ({}) })) as typeof fetch;

const timers: { fn: () => void; cancelled: boolean }[] = [];
globalThis.setTimeout = ((fn: () => void) => {
  const timer = { fn, cancelled: false };
  timers.push(timer);
  return timer as unknown as NodeJS.Timeout;
}) as typeof setTimeout;
globalThis.clearTimeout = ((timer: unknown) => {
  if (timer && typeof timer === 'object') (timer as { cancelled: boolean }).cancelled = true;
}) as typeof clearTimeout;

const sockets: FakeWebSocket[] = [];
class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  readyState = FakeWebSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  constructor(public url: string) {
    sockets.push(this);
  }
  send() {}
  close() {
    // The browser dispatches close later; the test decides when the event arrives.
    this.readyState = FakeWebSocket.CLOSED;
  }
}
const originalWebSocket = globalThis.WebSocket;
Object.defineProperty(globalThis, 'WebSocket', { value: FakeWebSocket, configurable: true, writable: true });

const { connect, disconnect, reconnect, onConnection } = await import('../../web/src/api.ts');

test('a stale socket close does not report an explicit reconnect offline', (t) => {
  t.after(() => {
    globalThis.fetch = originalFetch;
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
    Object.defineProperty(globalThis, 'WebSocket', { value: originalWebSocket, configurable: true, writable: true });
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as any)[key];
    }
  });

  const status: boolean[] = [];
  const offStatus = onConnection((up) => status.push(up));
  t.after(offStatus);
  const pending = () => timers.filter((timer) => !timer.cancelled);
  const drain = () => {
    for (const timer of timers.splice(0)) if (!timer.cancelled) timer.fn();
  };
  const open = (socket: FakeWebSocket) => {
    socket.readyState = FakeWebSocket.OPEN;
    socket.onopen?.();
  };
  const drop = (socket: FakeWebSocket) => {
    socket.readyState = FakeWebSocket.CLOSED;
    socket.onclose?.();
  };

  connect();
  assert.equal(sockets.length, 1, 'control: initial connect creates one socket');
  open(sockets[0]);
  assert.equal(status.at(-1), true, 'control: socket open reports online');

  drop(sockets[0]);
  assert.equal(status.at(-1), false, 'control: closing the current socket reports offline');
  assert.equal(pending().length, 1, 'control: closing the current socket schedules one reconnect');
  drain();
  assert.equal(sockets.length, 2, 'control: the scheduled reconnect opens a socket');
  open(sockets[1]);
  assert.equal(status.at(-1), true, 'control: reconnected socket reports online');

  disconnect();
  reconnect();
  assert.equal(sockets.length, 3, 'setup: an explicit reconnect opens a new socket');
  open(sockets[2]);
  assert.equal(status.at(-1), true, 'setup: the explicit reconnect reports online');

  drop(sockets[0]);
  assert.equal(status.at(-1), true, 'a stale socket close must not report the current socket offline');
  assert.equal(pending().length, 0, 'a stale socket close must not schedule another reconnect');
});
