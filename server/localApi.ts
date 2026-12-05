import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import * as auth from './auth.ts';
import { caffeinated } from './caffeinate.ts';
import { DATA_DIR, ROOT } from './config.ts';
import * as db from './db.ts';
import { bus } from './bus.ts';
import { hostname } from 'node:os';
import { existsSync, statSync } from 'node:fs';
import * as mesh from './mesh.ts';
import { metrics } from './sysmetrics.ts';
import { usageView } from './usage.ts';
import { safeRestart, updateState } from './safeRestart.ts';
import { ROLES, type Role } from './types.ts';
import { disposeRuntime, type ProjectRuntime } from './orchestrator.ts';
import { t } from './i18n.ts';

/**
 * A narrow API for the macOS menu bar app (menubar/): a summary, pause/resume, open/close a project, stop SelfDrive.
 * Only from this Mac (no proxy headers, loopback address) and only with the token in ~/.selfdrive/local-token (0600),
 * which changes on every daemon start. The full API stays behind the password.
 */
const TOKEN = randomBytes(24).toString('hex');
const TOKEN_FILE = join(DATA_DIR, 'local-token');
const INFO_FILE = join(DATA_DIR, 'daemon.json');

export function writeLocalFiles(port: number) {
  writeFileSync(TOKEN_FILE, TOKEN, { mode: 0o600 });
  chmodSync(TOKEN_FILE, 0o600);
  // What the menu bar app needs to start SelfDrive again after it was stopped.
  writeFileSync(
    INFO_FILE,
    JSON.stringify(
      {
        pid: process.pid,
        port,
        node: process.execPath,
        args: [...process.execArgv, process.argv[1]],
        cwd: process.cwd(),
        root: ROOT,
        // Finder-launched apps get a bare PATH; agents need the user's (nvm, ~/.local/bin…) to find claude/codex.
        env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SELFDRIVE_HOME: process.env.SELFDRIVE_HOME ?? '', NODE_ENV: process.env.NODE_ENV ?? 'production' },
        log: join(DATA_DIR, 'daemon.log'),
        startedAt: Date.now(),
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
}

/** On shutdown the token goes; daemon.json stays so the menu bar app can start SelfDrive again. */
export function removeLocalFiles() {
  rmSync(TOKEN_FILE, { force: true });
}

/**
 * The loopback + token gate. Exported so the mount can run it *before* `express.json`: the local API accepts a
 * 256 MB body for project import, and an unauthenticated caller must not be able to make the daemon buffer that.
 */
export function localGate(req: Request, res: Response, next: NextFunction) {
  const got = Buffer.from(String(req.headers['x-selfdrive-local'] ?? ''));
  const want = Buffer.from(TOKEN);
  if (!auth.isLocal(req) || req.headers.origin || got.length !== want.length || !timingSafeEqual(got, want)) return res.status(401).json({ error: 'unauthorized' });
  next();
}

/** An agent state for the menu bar (interface language; the field keeps its old name `stateTr`). */
const stateLabel = (s: string): string =>
  ({ stopped: t('kapalı'), starting: t('açılıyor'), idle: t('boşta'), working: t('çalışıyor'), waiting: t('onay bekliyor'), error: t('hata') })[s] ?? s;

export function localApi(runtime: (id: string) => ProjectRuntime, shutdown: () => void) {
  const r = express.Router();
  r.use(localGate);
  // `selfdrive pair-code` / `selfdrive invite` on a machine you are not sitting at (no password needed, this machine only).
  r.post('/mesh/code', (_req, res) => {
    if (!mesh.node().enabled) return res.status(400).json({ error: t('makineler arası bağlantı kapalı') });
    res.json(mesh.newCode());
  });
  r.post('/mesh/invite', (_req, res) => {
    try {
      res.json(mesh.createInvite());
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });
  // The installer (scripts/install.sh), on this machine: turn the mesh on and pair with the machine it came from.
  r.post('/mesh/setup', async (req, res) => {
    try {
      const { name, url, code } = (req.body ?? {}) as { name?: string; url?: string; code?: string };
      mesh.saveNode({ enabled: true, ...(name ? { name: String(name) } : {}) });
      await mesh.syncListener();
      const out = url && code ? await mesh.pairWith(String(url), String(code), 'tailscale') : null;
      res.json({ ok: true, paired: out?.peer.name ?? null, oneWay: out?.oneWay ?? null });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });
  r.get('/summary', (_req, res) => {
    const projects = db.projects.list().map((p) => {
      const rt = runtime(p.id);
      const tasks = db.tasks.list(p.id);
      const count = (s: string) => tasks.filter((t) => t.status === s).length;
      const agents = (ROLES as readonly Role[])
        .filter((role) => role !== 'auditor' || p.settings.auditor)
        .map((role) => {
          const st = rt.status(role);
          return { role, state: st.state, stateTr: stateLabel(st.state), activity: st.activity ?? '' };
        });
      return {
        id: p.id,
        name: p.name,
        running: p.running,
        hold: p.hold?.state ?? null,
        autopilot: p.settings.autopilot,
        agents,
        tasks: { open: tasks.length - count('done'), doing: count('in_progress'), review: count('review'), blocked: count('blocked'), done: count('done') },
        alerts: db.attention.open(p.id).map((a) => ({ id: a.id, role: a.role, need: a.need, reason: a.reason.slice(0, 400), createdAt: a.createdAt })),
      };
    });
    const last = metrics().samples.at(-1) ?? null;
    res.json({ pid: process.pid, caffeinated: caffeinated(), projects, system: last, usage: usageView(), uiLanguage: db.globalSettings.get().uiLanguage });
  });
  const act = (fn: (rt: ProjectRuntime) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      if (!db.projects.get(String(req.params.id))) return res.status(404).json({ error: 'no such project' });
      await fn(runtime(String(req.params.id)));
      res.json({ ok: true });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  };
  r.post('/projects/:id/hold', act((rt) => rt.hold()));
  r.post('/projects/:id/unhold', act((rt) => rt.unhold()));
  r.post('/projects/:id/run', act((rt) => rt.run()));
  r.post('/projects/:id/pause', act((rt) => rt.pause()));
  // Typing to an agent from this machine's shell (as the user would in the panel).
  r.post('/projects/:id/agents/:role/message', async (req, res) => {
    try {
      const role = String(req.params.role) as Role;
      if (!db.projects.get(String(req.params.id))) return res.status(404).json({ error: 'no such project' });
      if (!ROLES.includes(role)) throw new Error('unknown role');
      const text = String(req.body?.text ?? '').trim();
      if (!text) throw new Error('empty message');
      res.json({ ok: true, result: await runtime(String(req.params.id)).userMessage(role, text) });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });
  // Removing a project from SelfDrive (after it moved elsewhere). Its folder is left alone.
  r.delete('/projects/:id', async (req, res) => {
    const id = String(req.params.id);
    if (!db.projects.get(id)) return res.status(404).json({ error: 'no such project' });
    await disposeRuntime(id);
    db.projects.remove(id);
    bus.send({ type: 'projects', projects: db.projects.list() });
    res.json({ ok: true });
  });
  // Moving a project between machines (the folder itself is copied separately, e.g. with rsync).
  r.get('/projects/:id/export', (req, res) => {
    try {
      res.json(db.exportProject(String(req.params.id)));
    } catch (e: any) {
      res.status(404).json({ error: e.message });
    }
  });
  r.post('/projects/import', (req, res) => {
    try {
      const { bundle, path } = req.body as { bundle: db.ProjectBundle; path: string };
      if (typeof path !== 'string' || !path.startsWith('/') || !existsSync(path) || !statSync(path).isDirectory()) throw new Error(`folder not found here: ${path}`);
      // Parse the carried-over hold BEFORE importing: importProject() commits, so a bundle this route cannot read
      // must be refused with nothing written — otherwise the client's retry answers "already exists here".
      const hold = bundle?.project?.hold ? JSON.parse(String(bundle.project.hold)) : null;
      const id = db.importProject(bundle, path);
      const moved =
        `[SelfDrive move] This project now runs on another machine (${hostname()}), folder ${path}. ` +
        'Your earlier conversation stayed on the previous machine and is not available here. The board, task history, comments, ' +
        'evidence and checkpoints came along unchanged; the git repository was copied with all its branches.\n' +
        (hold?.note ? `Last note before the move: ${hold.note}\n` : '') +
        'Before you continue: read project_status and your messages, re-read the project instructions (CLAUDE.md / AGENTS.md) and ' +
        'the in-progress and review tasks with their comments, and check that the tools and local services the project needs work ' +
        'on this machine. Then carry on where the work stopped.';
      db.messages.add(id, { sender: 'system', recipient: 'manager', kind: 'system', text: moved });
      db.messages.add(id, { sender: 'system', recipient: 'developer', kind: 'system', text: moved, wake: false });
      bus.send({ type: 'projects', projects: db.projects.list() });
      res.json({ ok: true, id });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });
  r.post('/safe-restart', (_req, res) => {
    void safeRestart().catch((e) => console.error('[safe-restart]', e.message));
    res.json({ ok: true });
  });
  r.get('/update', (_req, res) => res.json(updateState()));
  // Graceful stop of the whole daemon: agents are stopped, sessions kept (same as Ctrl+C).
  r.post('/shutdown', (_req, res) => {
    res.json({ ok: true });
    setTimeout(shutdown, 100);
  });
  return r;
}
