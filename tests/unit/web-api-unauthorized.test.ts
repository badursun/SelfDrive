import assert from 'node:assert/strict';
import { test } from 'node:test';

// api.ts runs browser setup at import time, so this file owns its globals and fetch stub.
const storage = () => {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
  };
};

const globals = {
  location: { href: 'http://127.0.0.1:5317/' },
  history: { replaceState() {} },
  localStorage: storage(),
  sessionStorage: storage(),
  navigator: { languages: ['en-US'], language: 'en-US' },
  document: { documentElement: { lang: '' } },
} as Record<string, unknown>;
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries(globals)) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const originalFetch = globalThis.fetch;
let response: any = null;
globalThis.fetch = (async () => response) as typeof fetch;

const { apiAt, onUnauthorized } = await import('../../web/src/api.ts');

test('a paired-machine API 401 reports session loss like the local API', async (t) => {
  t.after(() => {
    globalThis.fetch = originalFetch;
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as any)[key];
    }
  });

  let called = 0;
  const off = onUnauthorized(() => void called++);
  try {
    response = { status: 200, ok: true, json: async () => ({ ok: true }) };
    await apiAt(null, 'GET', '/control');
    assert.equal(called, 0, 'control: a successful paired-machine request must not report session loss');

    response = { status: 401, ok: false, json: async () => ({ error: 'unauthorized' }) };
    await assert.rejects(apiAt(null, 'GET', '/projects'), /unauthorized/);
    assert.equal(called, 1, 'a paired-machine 401 must notify onUnauthorized listeners');
  } finally {
    off();
  }
});
