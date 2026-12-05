import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DATA_DIR } from './config.ts';
import * as db from './db.ts';

/**
 * The agents' own browser: Playwright MCP, headless, with a throw-away profile. It never touches the user's browser
 * or screen, works on a server without a display, and gives textual evidence (accessibility snapshot, console,
 * network). Claude and Codex get it as the MCP server `playwright`; Settings → Agent browser turns it off.
 * Linux also needs Chromium's system libraries once, as root: `npx playwright install-deps chromium`.
 */
export const PLAYWRIGHT_MCP = '@playwright/mcp@0.0.86'; // pinned: it depends on an alpha Playwright build
const NODE_DIR = dirname(process.execPath);
// npx of the Node that runs SelfDrive (the bundled runtime on an install), so no other Node is needed
const NPX = join(NODE_DIR, '..', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js');
const OUT = join(DATA_DIR, 'browser-out');
const pathEnv = () => ({ PATH: `${NODE_DIR}:${process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin'}` });

export interface StdioMcp {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export function browserMcp(): StdioMcp | null {
  if (db.globalSettings.get().agentBrowser === false || !existsSync(NPX)) return null;
  ensureBrowser();
  return { command: process.execPath, args: [NPX, '-y', PLAYWRIGHT_MCP, '--headless', '--isolated', '--browser', 'chromium', '--output-dir', OUT], env: pathEnv() };
}

let installing = false;
/** Chromium is downloaded once per Playwright MCP version, in the background, the first time an agent gets the browser. */
function ensureBrowser() {
  const mark = join(DATA_DIR, `browser-ready-${PLAYWRIGHT_MCP.split('@').pop()}`);
  // node --test runs: never start a 150 MB download from a unit test
  if (installing || existsSync(mark) || process.env.NODE_TEST_CONTEXT) return;
  installing = true;
  mkdirSync(OUT, { recursive: true });
  execFile(
    process.execPath,
    [NPX, '-y', PLAYWRIGHT_MCP, 'install-browser', 'chromium'],
    { env: { ...process.env, ...pathEnv() }, timeout: 15 * 60_000 },
    (err, _out, stderr) => {
      installing = false;
      if (err) console.error('[browser] Chromium for the agents could not be installed:', String(stderr || err.message).slice(-400));
      else writeFileSync(mark, new Date().toISOString());
    },
  );
}
