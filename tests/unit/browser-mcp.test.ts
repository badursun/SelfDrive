import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as db from '../../server/db.ts';
import { browserMcp, PLAYWRIGHT_MCP } from '../../server/browserMcp.ts';

test("the agents' browser: headless, throw-away profile, pinned version; off when the user turns it off", () => {
  const s = db.globalSettings.get();
  db.globalSettings.set({ ...s, agentBrowser: true });
  const on = browserMcp();
  assert.ok(on, 'on by default');
  assert.equal(on.command, process.execPath, 'runs on the Node that runs SelfDrive');
  for (const flag of ['--headless', '--isolated', PLAYWRIGHT_MCP]) assert.ok(on.args.includes(flag), `has ${flag}`);
  assert.ok(!on.args.some((a) => /--extension|--cdp-endpoint/.test(a)), "never attaches to the user's own browser");
  db.globalSettings.set({ ...s, agentBrowser: false });
  assert.equal(browserMcp(), null);
  db.globalSettings.set(s);
});
