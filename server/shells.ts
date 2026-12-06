import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename } from 'node:path';
import * as pty from 'node-pty';
import { bus } from './bus.ts';
import { agentEnv } from './env.ts';
import { TOOLS_BIN } from './tools.ts';
import { t } from './i18n.ts';

/**
 * Terminals on this machine (and so on a paired machine through it): a login shell as the user SelfDrive runs as
 * (on an installed server: the "selfdrive" user, never root). They stay open when the dialog closes and keep their
 * scrollback, so you come back to the same session; they end when the shell exits or you close them.
 */
interface Shell {
  id: string;
  title: string;
  cwd: string;
  createdAt: number;
  p: pty.IPty;
  buf: string;
  exit: number | null;
}
const shells = new Map<string, Shell>();
const MAX = 8;

export interface ShellView {
  id: string;
  title: string;
  cwd: string;
  createdAt: number;
  running: boolean;
  exit: number | null;
}
const view = (s: Shell): ShellView => ({ id: s.id, title: s.title, cwd: s.cwd, createdAt: s.createdAt, running: s.exit === null, exit: s.exit });

export const list = () => [...shells.values()].map(view).sort((a, b) => a.createdAt - b.createdAt);
export const get = (id: string) => {
  const s = shells.get(id);
  return s ? { ...view(s), buffer: s.buf } : null;
};

function loginShell() {
  for (const c of [process.env.SHELL, '/bin/zsh', '/bin/bash', '/bin/sh']) if (c && existsSync(c)) return c;
  return '/bin/sh';
}

export function open(cwd?: string, cols = 120, rows = 32): ShellView {
  // finished ones do not count against the limit
  for (const [id, s] of shells) if (s.exit !== null) shells.delete(id);
  if (shells.size >= MAX) throw new Error(t('En fazla {n} terminal açık olabilir; birini kapat', { n: MAX }));
  // A path can exist and still be a file (or a broken link to one); pty needs a real working directory.
  const dir = cwd && statSync(cwd, { throwIfNoEntry: false })?.isDirectory() ? cwd : homedir();
  const sh = loginShell();
  const p = pty.spawn(sh, ['-l'], {
    name: 'xterm-256color',
    cols: Math.min(Math.max(cols, 20), 300),
    rows: Math.min(Math.max(rows, 5), 100),
    cwd: dir,
    env: agentEnv({ TERM: 'xterm-256color', COLORTERM: 'truecolor', PATH: `${TOOLS_BIN}:${process.env.PATH ?? ''}` }),
  });
  const s: Shell = { id: randomUUID(), title: `${basename(sh)} · ${dir === homedir() ? '~' : basename(dir)}`, cwd: dir, createdAt: Date.now(), p, buf: '', exit: null };
  shells.set(s.id, s);
  p.onData((data) => {
    s.buf = (s.buf + data).slice(-300_000);
    bus.send({ type: 'shell', id: s.id, data });
  });
  p.onExit(({ exitCode }) => {
    s.exit = exitCode;
    bus.send({ type: 'shell-exit', id: s.id, code: exitCode });
    bus.send({ type: 'shells' });
  });
  bus.send({ type: 'shells' });
  return view(s);
}

export function close(id: string) {
  const s = shells.get(id);
  if (!s) return;
  if (s.exit === null) s.p.kill();
  shells.delete(id);
  bus.send({ type: 'shells' });
}
export function input(id: string, data: string) {
  const s = shells.get(id);
  if (s && s.exit === null) s.p.write(data);
}
export function resize(id: string, cols: number, rows: number) {
  const s = shells.get(id);
  if (s && s.exit === null && cols >= 20 && rows >= 5) s.p.resize(Math.min(cols, 300), Math.min(rows, 100));
}
export const closeAll = () => [...shells.keys()].forEach(close);
