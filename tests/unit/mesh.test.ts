import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkUrl, codeView, newCode, cancelCode } from '../../server/mesh.ts';

test('https is accepted anywhere; plain http only on the tailnet or this machine', () => {
  assert.equal(checkUrl('https://selfdrive.example.com/', 'internet'), 'https://selfdrive.example.com');
  assert.equal(checkUrl('selfdrive.example.com', 'internet'), 'https://selfdrive.example.com');
  assert.equal(checkUrl('100.101.102.103', 'tailscale'), 'http://100.101.102.103:4391');
  assert.equal(checkUrl('http://100.101.102.103:1881', 'tailscale'), 'http://100.101.102.103:1881');
  assert.equal(checkUrl('http://mac.tail1234.ts.net:1881', 'tailscale'), 'http://mac.tail1234.ts.net:1881');
  assert.equal(checkUrl('http://127.0.0.1:4399', 'local'), 'http://127.0.0.1:4399');
  assert.throws(() => checkUrl('http://203.0.113.5:1881', 'internet'), /https/i);
  assert.throws(() => checkUrl('http://100.200.1.1:1881', 'tailscale'), /https/i); // outside 100.64.0.0/10
  assert.throws(() => checkUrl('http://example.com', 'tailscale'), /https/i);
});

test('pairing codes are short, unambiguous and expire', () => {
  const { code, expires } = newCode();
  assert.match(code, /^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$/);
  assert.ok(expires - Date.now() > 9 * 60_000 && expires - Date.now() <= 10 * 60_000);
  assert.equal(codeView()?.triesLeft, 20);
  cancelCode();
  assert.equal(codeView(), null);
});
