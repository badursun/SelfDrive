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
globalThis.fetch = (async () => ({ status: 200, ok: true, json: async () => ({}) })) as typeof fetch;

const { connect, disconnect, reconnect } = await import('../../web/src/api.ts');

test('disconnect cancels a pending WebSocket reconnect', (t) => {
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const realWebSocket = globalThis.WebSocket;
  const timers: { fn: () => void; cancelled: boolean }[] = [];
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
      this.readyState = FakeWebSocket.CLOSED;
    }
  }

  Object.defineProperty(globalThis, 'WebSocket', { value: FakeWebSocket, configurable: true, writable: true });
  globalThis.setTimeout = ((fn: () => void) => {
    const timer = { fn, cancelled: false };
    timers.push(timer);
    return timer as unknown as NodeJS.Timeout;
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((timer: unknown) => {
    if (timer && typeof timer === 'object') (timer as { cancelled: boolean }).cancelled = true;
  }) as typeof clearTimeout;

  t.after(() => {
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
    Object.defineProperty(globalThis, 'WebSocket', { value: realWebSocket, configurable: true, writable: true });
    globalThis.fetch = originalFetch;
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as any)[key];
    }
  });

  const pending = () => timers.filter((t) => !t.cancelled);
  const drain = () => {
    for (const timer of timers.splice(0)) if (!timer.cancelled) timer.fn();
  };
  const drop = (socket: FakeWebSocket) => {
    socket.readyState = FakeWebSocket.CLOSED;
    socket.onclose?.();
  };

  connect();
  assert.equal(sockets.length, 1, 'control: initial connect creates one socket');

  drop(sockets[0]);
  assert.equal(pending().length, 1, 'control: a dropped socket schedules one reconnect');
  drain();
  assert.equal(sockets.length, 2, 'control: a dropped socket is reconnected');

  drop(sockets[1]);
  assert.equal(pending().length, 1, 'control: the next drop schedules another reconnect');
  disconnect();
  assert.equal(pending().length, 0, 'disconnect must cancel the pending reconnect timer');
  drain();
  assert.equal(sockets.length, 2, 'FAIL: no socket may be created after disconnect cancels a pending reconnect');

  reconnect();
  assert.equal(sockets.length, 3, 'control: explicit reconnect still opens one socket');
});
