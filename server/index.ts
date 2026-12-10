import { langMiddleware, locale, t } from './i18n.ts'; // first: sets the language source for t()
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import zlib from 'node:zlib';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { bus } from './bus.ts';
import { BASE_URL, HOST, IS_PROD, PORT, ROOT, SKILL_PATH, WEB_DEV_PORT, readSkill } from './config.ts';
import * as auth from './auth.ts';
import { claudeSessions, codexSessions } from './sessionList.ts';
import { catalog, defaultSkills, readSkillFile, skillInfo, writeSkillFile, migrateUserSkills, USER_SKILLS_DIR } from './skills.ts';
import * as docs from './projectDocs.ts';
import { localApi, localGate, removeLocalFiles, writeLocalFiles } from './localApi.ts';
import { resumeAfterRestart, safeRestart, updateState } from './safeRestart.ts';
import { commitImport, createSkill, previewImport, previewUpload, removeSkill, updateSkillMeta } from './skillImport.ts';
import { cleanTmp, latestProcesses, processOwner, startProcessWatch, stopLeft } from './processes.ts';
import { metrics, startMetrics } from './sysmetrics.ts';
import { startUsage, usageView } from './usage.ts';
import { startWatchdog, watchdogState } from './watchdog.ts';
import { applySelfUpdate, checkLatest, dismiss, peerSafeUpdate, releaseView, startReleaseCheck } from './releaseCheck.ts';
import { checkCommand, commandOf, guardHits, guardRules, hookDeny } from './guard.ts';
import { defaultRules, rulesFor, rulesHash } from './prompts.ts';
import { buildReport, markSeen, startReports, storedReports } from './report.ts';
import { pointDiff, revertPoint, taskPoints } from './gitpoints.ts';
import { broadcastGlobal, caffeinated, updateCaffeinate } from './caffeinate.ts';
import * as db from './db.ts';
import { tickCriteria } from './verify.ts';
import * as mesh from './mesh.ts';
import { buildMcpServer, toolsFor, validateTriggerMatch } from './mcp.ts';
import { disposeAll, disposeRuntime, lookupAgentToken, onAnyAgentStatus, runtime } from './orchestrator.ts';
import { adapterInfo, getAdapter, resolveBin } from './adapters/registry.ts';
import * as tools from './tools.ts';
import * as fsb from './fsBrowse.ts';
import * as gitClone from './gitClone.ts';
import * as shells from './shells.ts';
import * as models from './models.ts';
import * as shared from './shared.ts';
import * as mail from './mail.ts';
import * as telegram from './telegram.ts';
import * as files from './files.ts';
import { build, selfUpdate, updateJob } from './selfUpdate.ts';
import { ROLES, TASK_STATUSES, TRIGGER_EVENTS, type SkillView, type AgentBrief, type ClientMessage, type GlobalSettings, type GuardAction, type GuardRule, type ProjectSettings, type Role, type ServerMessage } from './types.ts';

const app = express();
app.disable('x-powered-by');
// Larger limit only for skill uploads (files picked on the computer); everything else stays small.
const BIG_BODY = /^(\/mesh)?\/api\/(skills\/upload\/preview|projects\/[^/]+\/docs\/upload|projects\/[^/]+\/files)$/;
// a project moved in from another machine: parsed (large) by the token-gated local API itself
const LOCAL_BIG = /^\/api\/local\/projects\/import$/;

// Another machine's screen: /m/<peer>/api/* goes to that machine with the pairing token (server/mesh.ts).
// Same gate as /api; registered before body parsing so the body streams through untouched.
const localUser = (req: Request) => auth.sameOrigin(req) && auth.isAuthenticated(req);
app.use(langMiddleware);
app.use(/^\/m\/([^/]+)(\/api\/.*)$/, (req, res) => {
  const [, peerId, rest] = req.originalUrl.match(/^\/m\/([^/]+)(\/api\/.*)$/) ?? [];
  if (!localUser(req) || req.headers['x-selfdrive'] !== '1') return void res.status(401).json({ error: 'unauthorized' });
  mesh.forward(req, res, peerId, rest.replace(/^\/api/, ''));
});

// Big bodies only for callers that are already known (a session, a paired machine, an agent token): an
// unauthenticated request through a tunnel or the tailnet gets a small parser before it is turned away.
const knownCaller = (req: express.Request) => {
  const seg = req.path.split('/');
  if (seg[1] === 'mcp' || seg[1] === 'hook') return !!lookupAgentToken(seg[2] ?? '');
  return !!mesh.peerOf(req) || auth.isAuthenticated(req);
};
const bigJson = express.json({ limit: '4mb' });
const smallJson = express.json({ limit: '64kb' });
app.use((req, res, next) => (BIG_BODY.test(req.path) || LOCAL_BIG.test(req.path) ? next() : (knownCaller(req) ? bigJson : smallJson)(req, res, next)));

// Big JSON answers (a project's state is megabytes on a large board) go gzipped when the client accepts it —
// matters through a tunnel or to another machine. Compressed off the event loop.
app.use((req, res, next) => {
  if (!/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) return next();
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    const text = JSON.stringify(body);
    if (text === undefined || text.length < 16_384) return json(body);
    zlib.gzip(text, { level: 6 }, (err, buf) => {
      if (err || res.headersSent) return err && !res.headersSent ? json(body) : undefined;
      res.setHeader('content-type', 'application/json; charset=utf-8');
      res.setHeader('content-encoding', 'gzip');
      res.setHeader('vary', 'accept-encoding');
      res.end(buf);
    });
    return res;
  };
  next();
});


// ---------------- agent-facing endpoints (authenticated by per-agent token in the path) ----------------

app.post('/hook/:token/:event', async (req, res) => {
  const who = lookupAgentToken(req.params.token);
  if (!who) return res.status(204).end();
  const rt = runtime(who.projectId);
  const agent = rt.agents[who.role];
  // Destructive-command guard: Claude's PreToolUse (main agent and subagents) and Codex's own PreToolUse hook ("guard").
  if (req.params.event === 'PreToolUse' || req.params.event === 'guard') {
    const command = commandOf(req.body?.tool_input);
    if (command) {
      const v = checkCommand({ projectId: who.projectId, project: rt.project.name, role: who.role }, command);
      if (v.decision === 'deny') return res.json(hookDeny(v.reason!));
    }
    if (req.params.event === 'guard') return res.status(204).end();
  }
  try {
    // Some hooks (PermissionRequest) wait for an answer and send it back as the hook's output.
    const out = await agent?.handleHook(req.params.event, req.body);
    if (out && typeof out === 'object') return res.json(out);
  } catch (err) {
    console.error('[hook]', err);
  }
  if (!res.headersSent) res.status(204).end();
});

app.all('/mcp/:token', async (req, res) => {
  const who = lookupAgentToken(req.params.token);
  if (!who) return res.status(404).json({ error: 'unknown agent' });
  if (req.method !== 'POST')
    return res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null });
  const server = buildMcpServer(who.projectId, who.role);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err: any) {
    console.error('[mcp]', err);
    if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: err.message }, id: null });
  }
});

// ---------------- UI API ----------------

// ---- login (open endpoints) ----
const authApi = express.Router();
authApi.use((req, res, next) => (auth.sameOrigin(req) ? next() : res.status(403).json({ error: 'cross-origin request' })));
authApi.get('/status', (req, res) => {
  res.json({ configured: auth.isConfigured(), authenticated: auth.isAuthenticated(req), canSetup: !auth.isConfigured() && auth.isLocal(req), uiLanguage: db.globalSettings.storedUiLanguage() });
});
authApi.post('/setup', (req, res) => {
  // First-run only, and only from this Mac: nobody on a tunnel can claim the app.
  if (auth.isConfigured()) return res.status(409).json({ error: t('Parola zaten belirlenmiş') });
  if (!auth.isLocal(req)) return res.status(403).json({ error: t('İlk parola yalnızca bu bilgisayardan (127.0.0.1) belirlenebilir') });
  const ip = auth.clientIp(req);
  const wait = auth.lockedFor(ip);
  if (wait) return res.status(429).json({ error: t('Çok fazla hatalı deneme. {n} sn sonra tekrar deneyin.', { n: Math.ceil(wait / 1000) }) });
  if (!auth.checkSetupCode(req.body?.code)) {
    auth.recordFailure(ip);
    return res.status(403).json({ error: t('Kurulum kodu hatalı. Bağlantıyı terminalde görmek için: selfdrive setup-link') });
  }
  try {
    auth.setPassword(String(req.body?.password ?? ''));
  } catch (e: any) {
    return res.status(400).json({ error: e.message });
  }
  res.set('Set-Cookie', auth.sessionCookie(req)).json({ ok: true });
});
authApi.post('/login', async (req, res) => {
  const ip = auth.clientIp(req);
  const wait = auth.lockedFor(ip);
  if (wait)
    return res.status(429).json({
      error:
        auth.lockReason(ip) === 'global'
          ? t('Son 10 dakikada farklı adreslerden çok sayıda hatalı parola denendi; güvenlik için girişler herkese {n} dk kapalı. Bu sen değilsen tünel adresin başkasının elinde olabilir.', { n: Math.ceil(wait / 60_000) })
          : t('Çok fazla hatalı deneme. {n} sn sonra tekrar deneyin.', { n: Math.ceil(wait / 1000) }),
    });
  if (!(await auth.verifyPassword(String(req.body?.password ?? '')))) {
    auth.recordFailure(ip);
    console.warn(`[auth] failed login from ${ip}`);
    return res.status(401).json({ error: t('Parola hatalı') });
  }
  auth.recordSuccess(ip);
  res.set('Set-Cookie', auth.sessionCookie(req)).json({ ok: true });
});
// Telegram Mini App: the launch data Telegram signed for the paired account opens a session (server/telegram.ts).
authApi.post('/telegram', (req, res) => {
  const ip = auth.clientIp(req);
  const wait = auth.lockedFor(ip);
  if (wait) return res.status(429).json({ error: t('Çok fazla hatalı deneme. {n} sn sonra tekrar deneyin.', { n: Math.ceil(wait / 1000) }) });
  if (!auth.sameOrigin(req) || !telegram.verifyInitData(String(req.body?.initData ?? ''))) {
    auth.recordFailure(ip);
    console.warn(`[auth] failed Telegram sign-in from ${ip}`);
    return res.status(401).json({ error: t('Telegram girişi doğrulanamadı') });
  }
  auth.recordSuccess(ip);
  res.set('Set-Cookie', auth.sessionCookie(req)).json({ ok: true });
});
authApi.post('/logout', (req, res) => {
  res.set('Set-Cookie', auth.endSession(req)).json({ ok: true });
});
app.use('/api/auth', authApi);
// The macOS menu bar app: local-only, token-gated, a handful of actions (server/localApi.ts). The gate runs before
// the parser so an unauthenticated caller cannot make the daemon buffer the 256 MB import body; the router keeps
// its own gate as well, for any other mount.
app.use('/api/local', localGate, express.json({ limit: '256mb' }), localApi(runtime, () => process.kill(process.pid, 'SIGTERM')));

const api = express.Router();
api.use((req: Request, res: Response, next: NextFunction) => {
  // Session cookie (SameSite=Strict) + same origin + a custom header no cross-site form can send.
  // A paired machine (token checked by mesh.meshRouter) acts as the user of this machine.
  if ((req as any).meshPeer) return next();
  if (!auth.sameOrigin(req) || req.headers['x-selfdrive'] !== '1' || !auth.isAuthenticated(req))
    return res.status(401).json({ error: 'unauthorized' });
  next();
});


api.post('/auth/password', async (req, res) => {
  const { current, next } = (req.body ?? {}) as { current?: string; next?: string };
  if (!(await auth.verifyPassword(String(current ?? '')))) return res.status(400).json({ error: t('Mevcut parola hatalı') });
  try {
    auth.setPassword(String(next ?? ''));
  } catch (e: any) {
    return res.status(400).json({ error: e.message });
  }
  res.set('Set-Cookie', auth.sessionCookie(req)).json({ ok: true });
});
const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown) => async (req: Request, res: Response) => {
    try {
      const out = await fn(req, res);
      if (!res.headersSent) res.json(out ?? { ok: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  };
const role = (r: string): Role => {
  if (!ROLES.includes(r as Role)) throw new Error('bad role');
  return r as Role;
};
const pid = (req: Request) => String(req.params.id);

function defaultSettings(): ProjectSettings {
  return {
    heartbeatMin: 10,
    autopilot: true,
    fullAuto: false,
    maxAutoWakes: 30,
    instructions: { manager: '', developer: '', auditor: '' },
    agents: {
      manager: { adapter: 'codex', model: null, effort: null, permission: 'read-only' },
      developer: { adapter: 'claude', model: null, effort: null, permission: 'acceptEdits' },
      auditor: { adapter: 'codex', model: null, effort: null, permission: 'read-only' },
    },
    auditor: false,
    doneChecks: [],
    skills: defaultSkills(),
    wipLimit: 1,
    phaseAdvance: 'ask',
    promptOverride: { manager: '', developer: '', auditor: '' },
    promptBase: { manager: '', developer: '', auditor: '' },
    servers: [],
    autoPush: { enabled: false, every: 5 },
  };
}

api.get('/adapters', wrap(() => adapterInfo()));
api.get('/models/:adapter', wrap((req) => models.modelsFor(String(req.params.adapter))));

// Agent CLIs on this machine: what is supported, installed, and installing/removing one (server/tools.ts).
// Sign-in state, cached 10 minutes for the inbox; refreshed whenever the tools dialog asks.
let loginCache: { at: number; v: Record<string, { loggedIn: boolean | null; detail: string }> } | null = null;
api.get(
  '/tools',
  wrap(async () => {
    const info = await adapterInfo();
    return info
      .filter((a) => !a.custom)
      .map((a) => {
        const spec = tools.TOOL_SPECS.find((t) => t.id === a.id);
        const bin = resolveBin(getAdapter(a.id)!.command);
        return {
          id: a.id,
          name: a.name,
          installed: a.installed,
          version: a.version,
          bin,
          managed: tools.isManaged(bin),
          installable: !!spec,
          pkg: spec?.pkg ?? null,
          canLogin: !!spec,
          home: spec?.home ?? null,
          job: tools.toolJob(a.id),
          term: tools.loginTerm(a.id) ? { running: tools.loginTerm(a.id)!.running } : null,
        };
      });
  }),
);
// Sign-in state is slower (each CLI is asked), so it is a separate call.
api.get(
  '/tools/login-state',
  wrap(async () => {
    const out: Record<string, { loggedIn: boolean | null; detail: string }> = {};
    await Promise.all(
      tools.TOOL_SPECS.map(async (t) => {
        out[t.id] = await tools.loginState(t.id, resolveBin(getAdapter(t.id)?.command ?? t.id));
      }),
    );
    loginCache = { at: Date.now(), v: out };
    return out;
  }),
);
api.get('/tools/:id/login', wrap((req) => tools.loginTerm(String(req.params.id))));
api.post(
  '/tools/:id/login',
  wrap((req) => {
    const id = String(req.params.id);
    const { cols, rows } = (req.body ?? {}) as { cols?: number; rows?: number };
    return tools.startLogin(id, resolveBin(getAdapter(id)?.command ?? ''), Number(cols) || 100, Number(rows) || 28);
  }),
);
api.delete('/tools/:id/login', wrap((req) => tools.stopLogin(String(req.params.id))));
api.post(
  '/tools/:id/:action',
  wrap((req) => {
    const action = req.params.action === 'uninstall' ? 'uninstall' : req.params.action === 'install' ? 'install' : null;
    if (!action) throw new Error(t('bilinmeyen işlem'));
    const id = String(req.params.id);
    if (action === 'uninstall' && !tools.isManaged(resolveBin(getAdapter(id)?.command ?? '')))
      throw new Error(t('Yalnızca SelfDrive\'ın kurduğu araçlar buradan kaldırılabilir'));
    loginCache = null;
    const job = tools.runTool(id, action, () => bus.send({ type: 'tools', id, state: tools.toolJob(id)!.state }));
    return { job };
  }),
);

/**
 * Where this machine keeps its projects: ~/Developer/projects if there is one (a developer's Mac), otherwise
 * ~/selfdrive-projects (created on first use) — e.g. /var/lib/selfdrive/selfdrive-projects on an installed server.
 */
const projectsDir = () => {
  const dev = join(homedir(), 'Developer', 'projects');
  return existsSync(dev) ? dev : join(homedir(), 'selfdrive-projects');
};
api.get(
  '/dirs',
  wrap((req) => {
    const projects = projectsDir();
    const asked = req.query.path ? fsb.expand(String(req.query.path)) : projects;
    if (asked === projects) mkdirSync(projects, { recursive: true });
    const known = new Map(db.projects.list().map((p) => [p.path, p.name] as [string, string]));
    const r = fsb.listDir(asked, { hidden: req.query.hidden === '1', projects: known });
    // `dirs` kept for older clients (a newer UI talking to an older machine, or the reverse)
    return { ...r, dirs: r.entries.filter((e) => e.dir).map((e) => e.name), home: homedir(), projects };
  }),
);
// ---- a project from a git URL (server/gitClone.ts) ----
api.get('/git/ssh-key', wrap(() => gitClone.sshKey()));
api.post('/git/ssh-key', wrap(() => gitClone.createSshKey()));
// the machine that clones: a key and an ssh alias for one GitHub repository
api.post('/git/repo-key', wrap((req) => gitClone.repoKey(String((req.body ?? {}).url ?? ''))));
// the machine the user sits at: its gh login grants that key on GitHub (never for a paired machine's request)
api.get('/git/gh', wrap((req) => (ownerOnly(req), gitClone.ghStatus())));
api.post(
  '/git/grant',
  wrap(async (req) => {
    ownerOnly(req);
    const { repo, publicKey, title, peerId } = (req.body ?? {}) as { repo?: string; publicKey?: string; title?: string; peerId?: string };
    const r = await gitClone.grant(String(repo ?? ''), String(publicKey ?? ''), String(title ?? 'SelfDrive'));
    // remembered so removing that machine can take the key back
    gitClone.rememberGrant({ peerId: peerId ? String(peerId) : null, repo: String(repo), publicKey: String(publicKey), title: String(title ?? 'SelfDrive'), at: Date.now() });
    return r;
  }),
);
api.post(
  '/projects/clone',
  wrap(async (req) => {
    const { url, name } = (req.body ?? {}) as { url?: string; name?: string };
    if (!url?.trim()) throw new Error(t('git adresi gerekli'));
    const folder = (name?.trim() || gitClone.nameFromUrl(url)).replace(/[^\w.-]+/g, '-');
    const base = projectsDir();
    mkdirSync(base, { recursive: true });
    const dest = join(base, folder);
    await gitClone.clone(url, dest);
    const p = db.projects.create(name?.trim() || folder, dest, defaultSettings());
    bus.send({ type: 'projects', projects: db.projects.list() });
    return p;
  }),
);
api.get(
  '/dirs/peek',
  wrap((req) => fsb.peek(String(req.query.path ?? ''), new Map(db.projects.list().map((p) => [p.path, p.name] as [string, string])))),
);
api.post(
  '/dirs/mkdir',
  wrap((req) => {
    const { parent, name } = (req.body ?? {}) as { parent?: string; name?: string };
    return fsb.makeDir(String(parent ?? ''), String(name ?? ''));
  }),
);

api.get('/projects', wrap(() => db.projects.list()));

// ---------------- shared projects across machines (server/shared.ts) ----------------

// every project's git identity: a paired machine looks for the same repository here
api.get(
  '/git-identities',
  wrap(async () => Promise.all(db.projects.list().map(async (p) => ({ projectId: p.id, name: p.name, path: p.path, ...(await shared.gitIdentity(p.path)) })))),
);
api.get(
  '/projects/:id/shared',
  wrap(async (req) => {
    const p = db.projects.get(pid(req));
    if (!p) throw new Error('project not found');
    return { identity: await shared.gitIdentity(p.path), links: shared.links(p.id), main: shared.isMain(p.id), prefix: shared.branchPrefix(), node: mesh.node().id };
  }),
);
api.post(
  '/projects/:id/links',
  wrap(async (req) => {
    ownerOnly(req);
    const p = db.projects.get(pid(req));
    if (!p) throw new Error('project not found');
    const { peerId, peerProjectId, main } = (req.body ?? {}) as { peerId?: string; peerProjectId?: string; main?: 'here' | 'peer' };
    const peer = mesh.peer(String(peerId));
    if (!peer?.url || !peer.token) throw new Error(t('Bu makineye ulaşılamıyor'));
    const theirs = (await mesh.call<any[]>(peer.url, '/mesh/api/git-identities', { token: peer.token })).find((x) => x.projectId === peerProjectId);
    if (!theirs) throw new Error(t('O makinede bu proje bulunamadı'));
    const mine = await shared.gitIdentity(p.path);
    if (!shared.sameRepo(mine, theirs)) throw new Error(t('İki proje aynı git deposu değil (uzak adres ve ilk commit farklı)'));
    const link: shared.Link = {
      id: randomUUID(),
      peerId: peer.id,
      peerName: peer.name,
      peerProjectId: theirs.projectId,
      peerProjectName: theirs.name,
      main: main === 'peer' ? 'peer' : 'here',
      remote: mine.remote ?? theirs.remote,
      createdAt: Date.now(),
    };
    await mesh.call(peer.url, `/mesh/api/projects/${encodeURIComponent(theirs.projectId)}/links/mirror`, {
      token: peer.token,
      body: { id: link.id, projectId: p.id, projectName: p.name, main: link.main, remote: link.remote },
    });
    shared.saveLinks(p.id, [...shared.links(p.id).filter((l) => !(l.peerId === peer.id && l.peerProjectId === link.peerProjectId)), link]);
    runtime(p.id).onLinksChanged();
    return link;
  }),
);
// ---- the shared project's mailbox (server/mail.ts) ----
api.get('/projects/:id/mail', wrap((req) => ({ threads: mail.threads(pid(req), { closed: req.query.closed === '1', q: String(req.query.q ?? '') }), counts: mail.counts(pid(req)), me: mesh.node().id })));
api.get(
  '/projects/:id/mail/thread/:tid',
  wrap((req) => {
    const thread = mail.thread(String(req.params.tid));
    if (!thread || thread.projectId !== pid(req)) throw new Error(t('konu bulunamadı'));
    return thread;
  }),
);
api.post(
  '/projects/:id/mail',
  wrap(async (req) => {
    if ((req as any).meshPeer) throw new Error('a paired machine writes through mail/mirror');
    const b = (req.body ?? {}) as { threadId?: string; subject?: string; toRole?: Role | null; text?: string; kind?: string };
    const kind = (['message', 'request', 'reply', 'close', 'reopen'] as const).find((k) => k === b.kind) ?? 'message';
    if (!b.text?.trim() && kind !== 'close' && kind !== 'reopen') throw new Error(t('boş mesaj'));
    const toRole = b.toRole && ROLES.includes(b.toRole) ? b.toRole : null;
    return mail.write(pid(req), { from: 'user', toRole, kind, text: b.text?.trim() || (kind === 'close' ? t('Konu kapatıldı.') : t('Konu yeniden açıldı.')), threadId: b.threadId, subject: b.subject });
  }),
);
api.post(
  '/projects/:id/mail/mirror',
  wrap((req) => {
    const peer = (req as any).meshPeer as mesh.Peer | undefined;
    if (!peer) throw new Error('only a paired machine writes a mirror');
    const p = db.projects.get(pid(req));
    if (!p) throw new Error('project not found');
    if (!shared.links(p.id).some((l) => l.peerId === peer.id)) throw new Error('this project is not shared with you');
    const b = (req.body ?? {}) as { thread: mail.Thread; items: mail.Item[] };
    mail.receive(p.id, peer.id, b.thread, (b.items ?? []).filter((i) => i.fromNode === peer.id));
    return { ok: true };
  }),
);

// the other side of a link, written by the paired machine itself
api.post(
  '/projects/:id/links/mirror',
  wrap((req) => {
    const peer = (req as any).meshPeer as mesh.Peer | undefined;
    if (!peer) throw new Error('only a paired machine writes a mirror link');
    const p = db.projects.get(pid(req));
    if (!p) throw new Error('project not found');
    const b = (req.body ?? {}) as { id: string; projectId: string; projectName: string; main: 'here' | 'peer'; remote: string | null };
    if (shared.links(p.id).some((l) => l.id === String(b.id) && l.peerId !== peer.id)) throw new Error('not your link');
    const link: shared.Link = {
      id: String(b.id),
      peerId: peer.id,
      peerName: peer.name,
      peerProjectId: String(b.projectId),
      peerProjectName: String(b.projectName ?? ''),
      main: b.main === 'here' ? 'peer' : 'here', // their "here" is our "peer"
      remote: b.remote ?? null,
      createdAt: Date.now(),
    };
    shared.saveLinks(p.id, [...shared.links(p.id).filter((l) => l.id !== link.id && !(l.peerId === peer.id && l.peerProjectId === link.peerProjectId)), link]);
    runtime(p.id).onLinksChanged();
    return { ok: true };
  }),
);
api.delete(
  '/projects/:id/links/:lid',
  wrap(async (req) => {
    const peerReq = (req as any).meshPeer as mesh.Peer | undefined;
    const p = db.projects.get(pid(req));
    if (!p) throw new Error('project not found');
    const l = shared.links(p.id).find((x) => x.id === req.params.lid);
    if (!l) return { ok: true };
    if (peerReq && peerReq.id !== l.peerId) throw new Error('not your link');
    shared.saveLinks(p.id, shared.links(p.id).filter((x) => x.id !== l.id));
    runtime(p.id).onLinksChanged();
    // removed here by the user: tell the other side too
    const peer = !peerReq ? mesh.peer(l.peerId) : null;
    if (peer?.url && peer.token)
      await mesh.call(peer.url, `/mesh/api/projects/${encodeURIComponent(l.peerProjectId)}/links/${encodeURIComponent(l.id)}`, { token: peer.token, method: 'DELETE' }).catch(() => {});
    return { ok: true };
  }),
);

// "Bana düşenler": everything on this machine that waits for the user, one list (the main machine merges the lists
// of all paired machines). Sign-in state runs each CLI, so it is cached (see loginCache).
api.get(
  '/inbox',
  wrap(async () => {
    const items: {
      kind: 'ask' | 'hold' | 'blocked' | 'login' | 'security';
      projectId?: string;
      projectName?: string;
      id?: number;
      title: string;
      detail?: string;
      options?: string[];
      approval?: boolean;
      role?: string;
      at: number;
    }[] = [];
    for (const p of db.projects.list()) {
      for (const a of db.attention.open(p.id))
        items.push({
          kind: 'ask',
          projectId: p.id,
          projectName: p.name,
          id: a.id,
          role: a.role,
          title: a.need,
          detail: a.reason,
          options: a.action ? [] : a.options,
          approval: !!a.action,
          at: a.createdAt,
        });
      if (p.hold && p.hold.reason && p.hold.reason !== 'user')
        items.push({
          kind: 'hold',
          projectId: p.id,
          projectName: p.name,
          title: p.hold.reason === 'limit' ? t('Kullanım limiti: duraklatıldı') : t('Bellek baskısı: duraklatıldı'),
          detail: p.hold.resumeAt
            ? t('{time}\'de kendiliğinden devam eder', { time: new Date(p.hold.resumeAt).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) })
            : (p.hold.note ?? undefined),
          at: p.hold.since,
        });
      const blocked = db.tasks.list(p.id).filter((t) => t.status === 'blocked');
      if (blocked.length)
        items.push({
          kind: 'blocked',
          projectId: p.id,
          projectName: p.name,
          title: t('{n} engelli görev', { n: blocked.length }),
          detail: blocked
            .slice(0, 3)
            .map((t) => `#${t.id} ${t.title}`)
            .join(' · '),
          at: Math.max(...blocked.map((t) => t.updatedAt ?? 0)),
        });
    }
    if (!loginCache || Date.now() - loginCache.at > 10 * 60_000) {
      const v: Record<string, { loggedIn: boolean | null; detail: string }> = {};
      await Promise.all(tools.TOOL_SPECS.map(async (t) => (v[t.id] = await tools.loginState(t.id, resolveBin(getAdapter(t.id)?.command ?? t.id)))));
      loginCache = { at: Date.now(), v };
    }
    for (const [id, st] of Object.entries(loginCache.v))
      if (st.loggedIn === false) items.push({ kind: 'login', title: t('{tool}: giriş yapılmamış', { tool: getAdapter(id)?.name ?? id }), detail: t('Kurulu ama giriş yapılmadığı için ajan bu araçla çalışamaz.'), at: 0 });
    const s = auth.sprayView();
    if (s) {
      const hm = (ts: number) => new Date(ts).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
      items.push({
        kind: 'security',
        title: s.until > Date.now() ? t('Parola saldırısı: girişler geçici olarak kapalı') : t('Parola saldırısı oldu'),
        detail: t(
          '{from}–{until} arasında farklı adreslerden {n} hatalı parola denendi; girişler {until}\'e kadar herkese (sana da) kapatıldı. Sen değilsen tünel adresin başkasının elinde: tüneli kapat ya da adresini değiştir, parolan kısaysa değiştir.',
          { from: hm(s.from), until: hm(s.until), n: s.count },
        ),
        at: s.from,
      });
    }
    return { items };
  }),
);
api.post('/auth/spray/dismiss', (_req, res) => {
  auth.dismissSpray();
  res.json({ ok: true });
});

api.post(
  '/projects',
  wrap((req) => {
    const { name, path, create } = req.body as { name?: string; path?: string; create?: boolean };
    if (!path) throw new Error('path is required');
    const full = resolve(path.replace(/^~(?=$|\/)/, homedir()));
    if (!existsSync(full)) {
      if (!create) throw new Error(t('Bu makinede böyle bir klasör yok: {path} ("Klasör yoksa oluştur"u işaretle)', { path: full }));
      mkdirSync(full, { recursive: true });
    } else if (!statSync(full).isDirectory()) throw new Error('not a folder');
    const p = db.projects.create(name?.trim() || full.split('/').pop()!, full, defaultSettings());
    bus.send({ type: 'projects', projects: db.projects.list() });
    return p;
  }),
);

api.patch(
  '/projects/:id',
  wrap(async (req) => {
    const { name, settings: sent } = req.body as { name?: string; settings?: ProjectSettings };
    if (name) db.projects.update(pid(req), { name });
    if (sent) {
      // A client that does not know a newer field (an older peer, an older tab) must not wipe it.
      const prev = runtime(pid(req)).settings;
      const settings = { ...prev, ...sent } as ProjectSettings;
      settings.promptOverride = { ...prev.promptOverride, ...(sent.promptOverride ?? {}) };
      settings.promptBase = { ...prev.promptBase };
      for (const r of ROLES) {
        const text = String(settings.promptOverride[r] ?? '').trim();
        settings.promptOverride[r] = text;
        // Remember which default the user's version started from, so the UI can tell when SelfDrive's default moves on.
        if (!text) settings.promptBase[r] = '';
        else if (text !== prev.promptOverride[r]?.trim() || !prev.promptBase[r])
          settings.promptBase[r] = rulesHash(defaultRules(r, runtime(pid(req)).project, settings));
      }
      for (const r of ROLES) {
        const c = settings.agents[r];
        if (!getAdapter(c.adapter)) throw new Error(`unknown adapter ${c.adapter}`);
        // backups: at most four, known adapters, plain fields only
        if (c.fallbacks !== undefined) {
          if (!Array.isArray(c.fallbacks)) throw new Error('fallbacks must be a list');
          c.fallbacks = c.fallbacks.slice(0, 4).map((l) => {
            if (!l || !getAdapter(String(l.adapter))) throw new Error(`unknown adapter ${l?.adapter}`);
            return { adapter: String(l.adapter), model: l.model ? String(l.model) : null, effort: l.effort ? String(l.effort) : null, permission: String(l.permission ?? '') };
          });
        }
      }
      await runtime(pid(req)).updateSettings(settings);
    }
    if (name) runtime(pid(req)).project = db.projects.get(pid(req))!;
    bus.send({ type: 'projects', projects: db.projects.list() });
    return db.projects.get(pid(req));
  }),
);

api.delete(
  '/projects/:id',
  wrap(async (req) => {
    await disposeRuntime(pid(req));
    db.projects.remove(pid(req));
    bus.send({ type: 'projects', projects: db.projects.list() });
  }),
);

api.get(
  '/projects/:id/state',
  wrap((req) => {
    const rt = runtime(pid(req));
    return {
      project: rt.project,
      agents: Object.fromEntries(ROLES.map((r) => [r, rt.status(r)])),
      tasks: db.tasks.list(rt.project.id),
      chat: Object.fromEntries(ROLES.map((r) => [r, db.chat.list(rt.project.id, r)])),
      events: db.events.list(rt.project.id),
      triggers: db.triggers.list(rt.project.id),
      messages: db.messages.list(rt.project.id),
      subagents: db.subagents.list(rt.project.id),
      evidence: db.evidence.list(rt.project.id),
      verifying: rt.verifyingList(),
      attention: db.attention.open(rt.project.id),
      runtime: rt.runtimeInfo(),
      ...(({ agents, left, tmp }) => ({ processes: agents, leftBehind: left, tmp }))(latestProcesses(rt.project.id)),
    };
  }),
);

api.post(
  '/projects/:id/reveal',
  wrap(async (req) => {
    const rt = runtime(pid(req));
    // Only meaningful on this Mac; harmless through a tunnel (opens Finder on the host).
    await new Promise<void>((resolve, reject) =>
      execFile('/usr/bin/open', [rt.project.path], (err) => (err ? reject(err) : resolve())),
    );
  }),
);

api.get(
  '/projects/:id/skills',
  wrap((req): SkillView[] => {
    const rt = runtime(pid(req));
    return catalog().map((s) => {
      const info = skillInfo(s);
      return {
        id: s.id,
        title: s.title,
        summary: s.summary,
        source: s.source,
        license: s.license,
        priority: s.priority,
        origin: s.origin,
        url: s.url,
        enabled: rt.settings.skills.includes(s.id),
        files: info.files,
        use: s.use,
      };
    });
  }),
);

// ---- adding your own skills ----
api.post('/skills/import/preview', wrap((req) => previewImport(String(req.body?.url ?? ''))));
// Files chosen on the user's computer arrive base64-encoded; this route alone accepts a larger body.
// Pause/resume without stopping the agents (see ProjectRuntime.hold), and the kanban timeline.
api.post('/projects/:id/hold', wrap((req) => runtime(pid(req)).hold(!!req.body?.force)));
api.post('/projects/:id/unhold', wrap((req) => runtime(pid(req)).unhold()));
api.get(
  '/projects/:id/history',
  wrap((req) => db.history.since(pid(req), Number(req.query.since) || 0, 1500, req.query.task != null ? Number(req.query.task) : undefined)),
);
// Projelendirme (planning) wizard; see ProjectRuntime.planning* and server/planning.ts.
const brief = (b: any) => ({
  goal: String(b?.goal ?? ''),
  users: String(b?.users ?? ''),
  features: String(b?.features ?? ''),
  constraints: String(b?.constraints ?? ''),
  existingCode: !!b?.existingCode,
});
api.post('/projects/:id/planning/stacks', wrap((req) => runtime(pid(req)).planningStacks(brief(req.body?.brief))));
api.post('/projects/:id/planning/start', wrap((req) => runtime(pid(req)).planningStart(brief(req.body?.brief), req.body?.stack ?? null)));
api.post('/projects/:id/planning/revise', wrap((req) => runtime(pid(req)).planningRevise(String(req.body?.feedback ?? ''))));
api.post('/projects/:id/planning/accept', wrap((req) => runtime(pid(req)).planningAccept()));
api.post('/projects/:id/planning/cancel', wrap((req) => runtime(pid(req)).planningCancel()));
// Safe restart (pause everything at a safe point, restart, resume); see server/safeRestart.ts.
api.post('/system/safe-restart', wrap((req) => void safeRestart({ timeoutMin: Number(req.body?.timeoutMin) || undefined }).catch((e) => console.error('[safe-restart]', e.message))));
api.get('/system/update', wrap(() => updateState()));
api.get('/system/watchdog', wrap(() => watchdogState()));
/** Destructive-command guard: the rules as they apply now (built-ins with the user's choice, then the user's own) and recent hits. */
api.get('/guard', wrap(() => ({ rules: guardRules(), hits: guardHits().slice(0, 50) })));
api.put(
  '/guard',
  wrap((req) => {
    const body = req.body as { rules?: Record<string, string>; custom?: any[] };
    const g = db.globalSettings.get();
    const ok = (a: unknown): a is GuardAction => a === 'allow' || a === 'warn' || a === 'block';
    const rules = Object.fromEntries(Object.entries(body.rules ?? g.guard.rules).filter((e): e is [string, GuardAction] => ok(e[1])));
    const custom = (Array.isArray(body.custom) ? body.custom : g.guard.custom).flatMap((r: any): GuardRule[] => {
      const pattern = String(r?.pattern ?? '').trim();
      const label = String(r?.label ?? '').trim() || pattern;
      if (!pattern) return [];
      try {
        new RegExp(pattern, 'i');
      } catch {
        throw new Error(t('Geçersiz desen: {pattern}', { pattern }));
      }
      return [{ id: String(r.id || `custom-${Math.random().toString(36).slice(2, 9)}`), label: label.slice(0, 120), pattern: pattern.slice(0, 500), action: ok(r.action) ? r.action : 'warn' }];
    });
    db.globalSettings.set({ ...g, guard: { rules, custom } });
    broadcastGlobal();
    return { rules: guardRules(), hits: guardHits().slice(0, 50) };
  }),
);
// Git checkpoints of closed tasks (server/gitpoints.ts).
api.get('/projects/:id/points', wrap((req) => taskPoints(pid(req))));
api.get('/projects/:id/points/:taskId/diff', wrap((req) => pointDiff(pid(req), runtime(pid(req)).project.path, Number(req.params.taskId))));
api.post(
  '/projects/:id/points/:taskId/revert',
  wrap(async (req) => {
    const rt = runtime(pid(req));
    if (rt.agents.developer?.state === 'working') throw new Error(t('Yazılımcı çalışırken geri alınmaz; önce projeyi duraklat'));
    const r = await revertPoint(pid(req), rt.project.path, Number(req.params.taskId));
    rt.event('task', `user reverted #${req.params.taskId} (${r.reverted} commit)`);
    rt.post({ sender: 'user', recipient: 'manager', kind: 'note', wake: false, taskId: Number(req.params.taskId), text: `I reverted the ${r.reverted} commit(s) of task #${req.params.taskId} (git revert). Its changes are no longer in the code.` });
    return r;
  }),
);
// Project reports: any period on demand; the daily ones are stored (last 14).
// An explicit `0` is a real epoch boundary; only an absent or unusable value gets the default window.
const reportTime = (value: unknown, fallback: number) => {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};
api.get(
  '/projects/:id/report',
  wrap((req) => buildReport(pid(req), reportTime(req.query.since, Date.now() - 12 * 3600_000), reportTime(req.query.until, Date.now()))),
);
api.get('/projects/:id/reports', wrap((req) => storedReports(pid(req)).map(({ id, at, seen, report }) => ({ id, at, seen, done: report.done.length, since: report.since, until: report.until }))));
api.get('/projects/:id/reports/:rid', wrap((req) => {
  const r = storedReports(pid(req)).find((x) => x.id === String(req.params.rid));
  if (!r) throw new Error('report not found');
  markSeen(pid(req), r.id);
  return r.report;
}));
// Machine load for the sidebar gauge: last 30 minutes, 5 s apart; `since` returns only newer samples.
api.get('/metrics', wrap((req) => metrics(Number(req.query.since) || 0)));
// Project documents for agents (docs/agents + a block in CLAUDE.md / AGENTS.md); see server/projectDocs.ts.
const proot = (req: Request) => runtime(pid(req)).project.path;
const docOpts = (b: any) => ({ when: b?.when, mandatory: b?.mandatory });
api.get('/projects/:id/docs', wrap((req) => docs.listDocs(proot(req))));
api.post('/projects/:id/docs/upload', express.json({ limit: '40mb' }), wrap((req) => docs.uploadDocs(proot(req), req.body?.files ?? [], docOpts(req.body))));
api.post('/projects/:id/docs/create', wrap((req) => docs.createDoc(proot(req), req.body?.name, String(req.body?.content ?? ''), docOpts(req.body))));
api.post('/projects/:id/docs/link', wrap((req) => docs.linkDoc(proot(req), req.body?.path, docOpts(req.body))));
api.put('/projects/:id/docs/meta', wrap((req) => docs.updateDoc(proot(req), String(req.body?.path), req.body ?? {})));
api.delete('/projects/:id/docs', wrap((req) => docs.removeDoc(proot(req), String(req.query.path))));
api.get('/projects/:id/docs/file', wrap((req) => ({ content: docs.readDoc(proot(req), String(req.query.path)) })));
api.put('/projects/:id/docs/file', wrap((req) => docs.writeDoc(proot(req), String(req.body?.path), String(req.body?.content ?? ''))));
// Files between the user and the manager (server/files.ts): upload as base64 JSON, read back as bytes.
api.post(
  '/projects/:id/files',
  express.json({ limit: '60mb' }),
  wrap((req) => {
    const list = Array.isArray(req.body?.files) ? req.body.files : [];
    if (!list.length) throw new Error(t('Dosya seçilmedi'));
    if (list.length > 20) throw new Error(t('En fazla {n} dosya', { n: 20 }));
    return list.map((f: any) => {
      const s = files.saveFile(pid(req), String(f?.name ?? 'file'), Buffer.from(String(f?.data ?? ''), 'base64'));
      return { stored: `${s.id}__${s.name}`, name: s.name, size: s.size, mime: s.mime };
    });
  }),
);
api.get('/projects/:id/files/:stored', (req, res) => {
  const f = files.findFile(String(req.params.id), String(req.params.stored));
  if (!f) return void res.status(404).json({ error: 'not found' });
  const inline = files.INLINE.has(f.mime);
  res.setHeader('content-type', inline ? f.mime : 'application/octet-stream');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('content-security-policy', "default-src 'none'; sandbox");
  res.setHeader('content-disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  res.sendFile(f.path);
});
api.post('/skills/upload/preview', express.json({ limit: '40mb' }), wrap((req) => previewUpload(req.body?.files ?? [])));

api.post(
  '/skills/import/commit',
  wrap(async (req) => {
    const added = commitImport(String(req.body?.token ?? ''), Array.isArray(req.body?.dirs) ? req.body.dirs.map(String) : []);
    const pid = req.body?.projectId ? String(req.body.projectId) : null;
    if (pid) {
      const rt = runtime(pid);
      await rt.updateSettings({ ...rt.settings, skills: [...new Set([...rt.settings.skills, ...added.map((a) => a.id)])] });
      bus.send({ type: 'projects', projects: db.projects.list() });
    }
    return added;
  }),
);

api.post(
  '/skills/create',
  wrap(async (req) => {
    const s = createSkill(String(req.body?.name ?? ''), String(req.body?.description ?? ''), String(req.body?.body ?? ''));
    const pid = req.body?.projectId ? String(req.body.projectId) : null;
    if (pid) {
      const rt = runtime(pid);
      await rt.updateSettings({ ...rt.settings, skills: [...new Set([...rt.settings.skills, s.id])] });
      bus.send({ type: 'projects', projects: db.projects.list() });
    }
    return s;
  }),
);

api.put('/skills/:sid/meta', wrap((req) => updateSkillMeta(String(req.params.sid), req.body ?? {})));

api.delete(
  '/skills/:sid',
  wrap(async (req) => {
    const id = String(req.params.sid);
    removeSkill(id);
    // Switch it off wherever it was on.
    for (const p of db.projects.list())
      if (p.settings.skills.includes(id)) {
        const rt = runtime(p.id);
        await rt.updateSettings({ ...rt.settings, skills: rt.settings.skills.filter((x) => x !== id) });
      }
    bus.send({ type: 'projects', projects: db.projects.list() });
  }),
);

api.get('/skills/:sid/file', wrap((req) => ({ content: readSkillFile(String(req.params.sid), String(req.query.path ?? '')) })));

api.put(
  '/skills/:sid/file',
  wrap((req) => {
    writeSkillFile(String(req.params.sid), String(req.body?.path ?? ''), String(req.body?.content ?? ''));
  }),
);

api.get('/projects/:id/processes', wrap((req) => latestProcesses(pid(req))));

api.post(
  '/projects/:id/processes/:pid/kill',
  wrap((req) => {
    const target = Number(req.params.pid);
    // Only processes that run under this project's own agents can be stopped from here.
    if (!Number.isInteger(target) || processOwner(target) !== pid(req)) throw new Error(t('bu süreç bu projenin ajanlarına ait değil'));
    const rt = runtime(pid(req));
    if (Object.values(rt.agents).some((a) => a?.pid() === target)) throw new Error(t('ajanın kendisini buradan değil, ajan çubuğundaki Kapat ile durdur'));
    // Something left behind goes with everything under it; a process under a live agent alone.
    if (req.body?.force || !stopLeft(pid(req), target)) process.kill(target, req.body?.force ? 'SIGKILL' : 'SIGTERM');
    rt.event('control', `user stopped process ${target}${req.body?.force ? ' (SIGKILL)' : ''}`);
  }),
);

api.post(
  '/projects/:id/left/stop',
  wrap((req) => {
    const n = stopLeft(pid(req));
    runtime(pid(req)).event('control', `user stopped ${n} process(es) the agents left behind`);
    return { stopped: n };
  }),
);

api.post(
  '/projects/:id/tmp/clean',
  wrap((req) => {
    // From the UI: anything idle for an hour goes (the automatic sweep waits a day).
    const n = cleanTmp(pid(req), 3600_000);
    runtime(pid(req)).event('control', `user cleared ${n} item(s) from the agents' temporary folder`);
    return { removed: n };
  }),
);

api.post(
  '/projects/:id/attention/:aid',
  wrap(async (req) => {
    const answer = typeof req.body?.answer === 'string' && req.body.answer.trim() ? req.body.answer.trim() : null;
    const approve = typeof req.body?.approve === 'boolean' ? req.body.approve : undefined;
    await runtime(pid(req)).answerAttention(Number(req.params.aid), answer, approve);
  }),
);

api.post(
  '/projects/:id/run',
  wrap(async (req) => {
    await runtime(pid(req)).run();
    updateCaffeinate();
  }),
);

api.post(
  '/projects/:id/pause',
  wrap(async (req) => {
    await runtime(pid(req)).pause();
    updateCaffeinate();
  }),
);

api.get(
  '/projects/:id/agents/:role/brief',
  wrap((req): AgentBrief => {
    const rt = runtime(pid(req));
    const r = role(String(req.params.role));
    const s = rt.settings;
    const def = defaultRules(r, rt.project, s);
    const overridden = !!s.promptOverride[r]?.trim();
    return {
      role: r,
      systemPrompt: rt.systemPrompt(r),
      rules: rulesFor(r, rt.project, s),
      defaultRules: def,
      overridden,
      defaultChanged: overridden && !!s.promptBase[r] && s.promptBase[r] !== rulesHash(def),
      skillPath: SKILL_PATH,
      skill: readSkill(),
      tools: toolsFor(r),
      mcpUrl: rt.mcpUrl(r).replace(/[0-9a-f]{20,}/, '<agent-token>'),
    };
  }),
);

api.get(
  '/projects/:id/agents/:role/sessions',
  wrap((req) => {
    const rt = runtime(pid(req));
    const r = role(String(req.params.role));
    const adapter = rt.settings.agents[r].adapter;
    const sessions = adapter === 'claude' ? claudeSessions(rt.project.path) : adapter === 'codex' ? codexSessions(rt.project.path) : [];
    return { adapter, current: db.sessions.get(rt.project.id, r, adapter)?.sessionId ?? null, sessions };
  }),
);

api.post(
  '/projects/:id/agents/:role/session',
  wrap(async (req) => {
    const rt = runtime(pid(req));
    const r = role(String(req.params.role));
    if (rt.project.hold) throw new Error('project is held; resume it before picking a session');
    const sessionId = String(req.body?.sessionId ?? '');
    if (!/^[0-9a-f-]{16,}$/i.test(sessionId)) throw new Error('bad session id');
    const adapter = rt.settings.agents[r].adapter;
    db.sessions.set(rt.project.id, r, adapter, sessionId, true);
    db.kv.set(`picked:${rt.project.id}:${r}`, sessionId);
    rt.event('agent', `${r}: continuing ${adapter} session ${sessionId.slice(0, 8)} picked by the user`);
    if (rt.agents[r]) await rt.restartAgent(r);
    else await rt.startAgent(r);
    return rt.status(r);
  }),
);

api.get(
  '/projects/:id/subagents/:sid/transcript',
  wrap((req) => runtime(pid(req)).subagentTranscript(String(req.params.sid))),
);

api.get(
  '/projects/:id/tasks/:taskId/comments',
  wrap((req) => {
    const t = db.tasks.get(Number(req.params.taskId));
    if (!t || t.projectId !== pid(req)) throw new Error('task not found');
    return db.tasks.comments(t.id);
  }),
);

api.post(
  '/projects/:id/tasks/:taskId/comments',
  wrap((req) => {
    const rt = runtime(pid(req));
    const t = db.tasks.get(Number(req.params.taskId));
    if (!t || t.projectId !== rt.project.id) throw new Error('task not found');
    const text = String(req.body?.text ?? '').trim();
    if (!text) throw new Error('empty comment');
    const c = db.tasks.comment(t.id, 'user', text);
    rt.taskEvent(`user commented on #${t.id}`, t.id);
    rt.post({ sender: 'user', recipient: 'manager', kind: 'note', wake: false, taskId: t.id, text: `Comment on task #${t.id} "${t.title}": ${text}` });
    return c;
  }),
);

// ---- Telegram bot of this machine (server/telegram.ts); the token is write-only ----
api.get('/telegram', wrap(() => telegram.view()));
api.put('/telegram/token', wrap((req) => telegram.setToken(String(req.body?.token ?? ''))));
api.put('/telegram/enabled', wrap((req) => telegram.setEnabled(!!req.body?.enabled)));
api.put('/telegram/web-app', wrap((req) => telegram.setWebAppUrl(req.body?.url ? String(req.body.url) : null)));
api.get('/telegram/web-app/help', wrap(() => telegram.webAppHelp()));
api.post('/telegram/web-app/serve', wrap((req) => (ownerOnly(req), telegram.enableServe())));
api.put('/telegram/task-events', wrap((req) => telegram.setTaskEvents(!!req.body?.enabled)));
api.post('/telegram/pair', wrap(() => telegram.newPairCode()));
api.delete('/telegram/owner', wrap(() => telegram.unpair()));
api.delete('/telegram', wrap(() => telegram.removeBot()));

api.get('/global', wrap(() => ({ settings: db.globalSettings.get(), caffeinated: caffeinated() })));
api.put(
  '/global',
  wrap((req) => {
    const s = { ...db.globalSettings.get(), ...(req.body as Partial<GlobalSettings>) };
    db.globalSettings.set(s);
    updateCaffeinate();
    broadcastGlobal();
    return { settings: s, caffeinated: caffeinated() };
  }),
);

api.post(
  '/projects/:id/agents/:role/:action',
  wrap(async (req) => {
    const rt = runtime(pid(req));
    const r = role(String(req.params.role));
    const action = String(req.params.action);
    // A user pause means no agent work or new agent process until resume. Stop/interrupt/messages still go
    // through so the user can settle a held project; only lifecycle actions that start an agent are refused.
    if (rt.project.hold && (action === 'start' || action === 'restart' || action === 'new-session'))
      throw new Error(t('Proje duraklatıldı; ajan ancak devam ettirdikten sonra başlatılabilir'));
    switch (action) {
      case 'start':
        await rt.startAgent(r);
        break;
      case 'stop':
        await rt.stopAgent(r);
        break;
      case 'restart':
        await rt.restartAgent(r);
        break;
      case 'new-session':
        await rt.restartAgent(r, { fresh: true });
        break;
      case 'interrupt':
        await rt.agents[r]?.interrupt();
        break;
      case 'compact':
        await rt.agents[r]?.compact();
        break;
      case 'message': {
        const text = String(req.body?.text ?? '').trim();
        // attachments: stored names from POST /projects/:id/files
        const attached = (Array.isArray(req.body?.files) ? req.body.files : []).slice(0, 20).map((n: unknown) => {
          const f = files.findFile(rt.project.id, String(n));
          if (!f) throw new Error(t('Ek bulunamadı: {name}', { name: String(n) }));
          return f;
        });
        if (!text && !attached.length) throw new Error('empty message');
        return { result: await rt.userMessage(r, (text || t('(dosya ekledim)')) + files.attachBlock(attached)) };
      }
      case 'wake':
        rt.post({ sender: 'user', recipient: 'manager', kind: 'system', text: 'The user asks you to check the current state (below) and keep the work moving.' });
        break;
      case 'approval': {
        const { id, option } = req.body as { id: string; option: string };
        if (!rt.agents[r]?.resolveApproval(id, option)) throw new Error('approval not found');
        break;
      }
      default:
        throw new Error(`unknown action ${action}`);
    }
    rt.broadcastStatus(r);
    return rt.status(r);
  }),
);

api.post(
  '/projects/:id/tasks',
  wrap((req) => {
    const rt = runtime(pid(req));
    const t = db.tasks.create(rt.project.id, req.body, 'user');
    rt.taskEvent(`user created #${t.id} ${t.title}`, t.id);
    rt.post({ sender: 'user', recipient: 'manager', kind: 'note', wake: false, taskId: t.id, text: `I added task #${t.id} "${t.title}" (${t.status}).` });
    return t;
  }),
);

api.patch(
  '/projects/:id/tasks/:taskId',
  wrap((req) => {
    const rt = runtime(pid(req));
    const t = db.tasks.get(Number(req.params.taskId));
    if (!t || t.projectId !== rt.project.id) throw new Error('task not found');
    const { status, ...rest } = req.body ?? {};
    if (status && !TASK_STATUSES.includes(status)) throw new Error('bad status');
    db.tasks.update(t.id, rest, 'user');
    if (status === 'done' && t.status !== 'done') rt.userOverrideDone(t.id);
    if (status && status !== t.status) rt.setTaskStatus(db.tasks.get(t.id)!, status, 'user');
    else rt.broadcastTask(t.id);
    return db.tasks.get(t.id);
  }),
);

api.delete(
  '/projects/:id/tasks/:taskId',
  wrap((req) => {
    const rt = runtime(pid(req));
    const t = db.tasks.get(Number(req.params.taskId));
    if (!t || t.projectId !== rt.project.id) throw new Error('task not found');
    db.tasks.remove(t.id, 'user');
    rt.taskEvent(`user deleted #${t.id} ${t.title}`, t.id);
  }),
);

api.post(
  '/projects/:id/tasks/:taskId/dispatch',
  wrap(async (req) => {
    const rt = runtime(pid(req));
    const t = db.tasks.get(Number(req.params.taskId));
    if (!t || t.projectId !== rt.project.id) throw new Error('task not found');
    return { result: await rt.dispatch(t.description || t.title, t.id, 'user') };
  }),
);

api.post(
  '/projects/:id/triggers',
  wrap((req) => {
    const rt = runtime(pid(req));
    const { event, match, target, message } = req.body ?? {};
    if (!TRIGGER_EVENTS.includes(event)) throw new Error('bad event');
    if (typeof message !== 'string' || !message.length) throw new Error('message required');
    validateTriggerMatch(match);
    const t = db.triggers.create(rt.project.id, { event, match: match || null, target: role(target), message }, 'user');
    rt.broadcastTriggers();
    return t;
  }),
);

api.patch(
  '/projects/:id/triggers/:tid',
  wrap((req) => {
    const rt = runtime(pid(req));
    const t = db.triggers.get(Number(req.params.tid));
    if (!t || t.projectId !== rt.project.id) throw new Error('not found');
    db.triggers.setEnabled(t.id, !!req.body?.enabled);
    rt.broadcastTriggers();
  }),
);

api.delete(
  '/projects/:id/triggers/:tid',
  wrap((req) => {
    const rt = runtime(pid(req));
    const t = db.triggers.get(Number(req.params.tid));
    if (!t || t.projectId !== rt.project.id) throw new Error('not found');
    db.triggers.remove(t.id);
    rt.broadcastTriggers();
  }),
);

// ---------------- machines (mesh) — this machine's own list; a peer may not manage it ----------------

const ownerOnly = (req: Request) => {
  if ((req as any).meshPeer) throw new Error(t('Makine listesi yalnızca o makinenin kendisinden yönetilir'));
};
const meshState = async () => {
  const n = mesh.node();
  const ts = await mesh.tailscale();
  return {
    node: { id: n.id, name: n.name, enabled: n.enabled, publicUrl: n.publicUrl, version: mesh.meshVersion },
    urls: await mesh.myUrls(),
    tailscale: { installed: ts.installed, running: ts.running, ip: ts.ip, dnsName: ts.dnsName },
    code: mesh.codeView(),
    peers: mesh.peers().map(mesh.view),
  };
};
api.get('/mesh', wrap((req) => (ownerOnly(req), meshState())));
api.put(
  '/mesh/node',
  wrap(async (req) => {
    ownerOnly(req);
    const b = req.body ?? {};
    mesh.saveNode({
      ...(typeof b.name === 'string' ? { name: b.name } : {}),
      ...(typeof b.enabled === 'boolean' ? { enabled: b.enabled } : {}),
      ...('publicUrl' in b ? { publicUrl: b.publicUrl ? String(b.publicUrl) : null } : {}),
    });
    await mesh.syncListener();
    return meshState();
  }),
);
api.post('/mesh/code', wrap((req) => (ownerOnly(req), mesh.newCode())));
api.post('/mesh/invite', wrap((req) => (ownerOnly(req), mesh.createInvite())));
api.get(
  '/mesh/release',
  wrap((req) => {
    ownerOnly(req);
    const r = mesh.latestRelease();
    return r ? { version: r.manifest.version, commit: r.manifest.commit, builtAt: r.manifest.builtAt, targets: Object.keys(r.manifest.bundles) } : null;
  }),
);
api.delete('/mesh/code', wrap((req) => (ownerOnly(req), mesh.cancelCode())));
api.post('/mesh/discover', wrap((req) => (ownerOnly(req), mesh.discover())));
api.post(
  '/mesh/pair',
  wrap((req) => {
    ownerOnly(req);
    const b = req.body ?? {};
    const via = (['tailscale', 'internet', 'local'] as const).find((v) => v === b.via) ?? 'tailscale';
    return mesh.pairWith(String(b.url ?? ''), String(b.code ?? ''), via);
  }),
);
api.post('/mesh/check', wrap(async (req) => (ownerOnly(req), await mesh.checkPeers(), meshState())));
api.get('/mesh/peers/:peer/grants', wrap((req) => (ownerOnly(req), gitClone.grants(String(req.params.peer)).map((g) => ({ repo: g.repo, title: g.title, at: g.at })))));
api.delete(
  '/mesh/peers/:peer',
  wrap(async (req) => {
    ownerOnly(req);
    const id = String(req.params.peer);
    // ?revoke=1: also take back the GitHub deploy keys this machine gave it
    const revoked = req.query.revoke === '1' ? await gitClone.revokeGrants(id) : [];
    await mesh.unpair(id);
    return { revoked };
  }),
);
// Update a paired machine: give it a fresh invite and ask it to update itself (server/selfUpdate.ts).
api.post(
  '/mesh/peers/:peer/update',
  wrap(async (req) => {
    ownerOnly(req);
    const p = mesh.peer(String(req.params.peer));
    if (!p?.url || !p.token) throw new Error(t('Bu makineye ulaşılamıyor'));
    const inv = mesh.createInvite();
    return mesh.call(p.url, '/mesh/api/system/self-update', { token: p.token, body: { from: inv.from }, timeoutMs: 15_000 });
  }),
);
api.get('/mesh/peers/:peer/update', wrap(async (req) => {
  ownerOnly(req);
  const p = mesh.peer(String(req.params.peer));
  if (!p?.url || !p.token) throw new Error(t('Bu makineye ulaşılamıyor'));
  return mesh.call(p.url, '/mesh/api/system/self-update', { token: p.token, timeoutMs: 8000 });
}));
// This machine updating itself: asked by a paired machine (it sends the release URL) or by the local user.
api.post(
  '/system/self-update',
  wrap((req) => {
    const from = String((req.body ?? {}).from ?? '');
    if (!/^https?:\/\//.test(from)) throw new Error(t('kaynak adres gerekli'));
    mesh.checkUrl(from, 'tailscale'); // plain http only inside the tailnet: the bundle is code
    const busy = db.projects.list().flatMap((p) => runtime(p.id).busyRoles().map((r) => `${p.name}/${r}`));
    // a sign-in waiting for the user's approval would be cut off by the restart
    for (const spec of tools.TOOL_SPECS) if (tools.loginTerm(spec.id)?.running) busy.push(t('{tool} girişi', { tool: spec.id }));
    const openShells = shells.list().filter((x) => x.running).length;
    if (openShells && !(req.body ?? {}).force) busy.push(t('{n} açık terminal', { n: openShells }));
    return selfUpdate(from, () => busy, () => process.kill(process.pid, 'SIGTERM'));
  }),
);
api.get('/system/self-update', wrap(() => ({ job: updateJob(), build: build() })));

// A newer SelfDrive release (server/releaseCheck.ts): the banner's data, and updating this or a paired machine.
api.get('/system/release', wrap(() => releaseView()));
api.post('/system/release/check', wrap(async (req) => (ownerOnly(req), await checkLatest(), releaseView())));
api.post(
  '/system/release/dismiss',
  wrap((req) => (ownerOnly(req), dismiss((req.body ?? {}).how === 'skip' ? 'skip' : 'later'))),
);
api.post(
  '/system/release/apply',
  wrap((req) => {
    ownerOnly(req);
    // runs for minutes (projects settle first); progress arrives over the WebSocket
    void applySelfUpdate().catch((e) => console.error('[update]', e.message));
    return releaseView();
  }),
);
api.post('/mesh/peers/:peer/safe-update', wrap((req) => (ownerOnly(req), peerSafeUpdate(String(req.params.peer)))));

// Terminals on this machine (server/shells.ts): they outlive the dialog; closed only on purpose or when they exit.
api.get('/shells', wrap(() => shells.list()));
api.get('/shells/:sid', wrap((req) => shells.get(String(req.params.sid))));
api.post(
  '/shells',
  wrap((req) => {
    const { cwd, cols, rows } = (req.body ?? {}) as { cwd?: string; cols?: number; rows?: number };
    return shells.open(cwd ? fsb.expand(String(cwd)) : undefined, Number(cols) || 120, Number(rows) || 32);
  }),
);
api.delete('/shells/:sid', wrap((req) => shells.close(String(req.params.sid))));

app.use('/api', api);
// Other machines: hello, pairing, and the same API for a paired peer (server/mesh.ts).
app.use('/mesh', mesh.meshRouter(api));

// ---------------- static UI (production) ----------------

const dist = join(ROOT, 'web', 'dist');
if (IS_PROD && existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^\/(?!api|mcp|hook|ws).*/, (_req, res) => res.sendFile(join(dist, 'index.html')));
}

// ---------------- WebSocket ----------------

const server = createServer(app);
// messages over 2 KB compressed (board snapshots, history); small terminal chunks pass as they are
const WS_OPTS = { noServer: true, perMessageDeflate: { threshold: 2048 } } as const;
const wss = new WebSocketServer(WS_OPTS);
const relay = new WebSocketServer(WS_OPTS);
const onUpgrade = (req: import('node:http').IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => {
  // a plain event listener: anything thrown here would take the whole daemon down
  try {
    upgrade(req, socket, head);
  } catch (e: any) {
    console.warn('[ws] upgrade refused:', e?.message);
    socket.destroy();
  }
};
const upgrade = (req: import('node:http').IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => {
  const url = new URL(req.url ?? '/', BASE_URL);
  const deny = () => {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
  };
  // A paired machine watching this one.
  if (url.pathname === '/mesh/ws') return mesh.peerOf(req) ? wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req)) : deny();
  // This browser watching another machine: relay to it.
  const m = url.pathname.match(/^\/m\/([^/]+)\/ws$/);
  if (m) {
    if (!auth.sameOrigin(req) || !auth.isAuthenticated(req)) return deny();
    return mesh.relaySocket(decodeURIComponent(m[1]), req, socket, head, (cb) => relay.handleUpgrade(req, socket, head, cb));
  }
  if (url.pathname !== '/ws' || !auth.sameOrigin(req) || !auth.isAuthenticated(req)) return deny();
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
};
server.on('upgrade', onUpgrade);

const clients = new Set<WebSocket>();
wss.on('connection', (ws) => {
  clients.add(ws);
  ws.on('close', () => clients.delete(ws));
  ws.on('message', (raw) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (msg.type === 'tool-term-input') return tools.loginInput(String(msg.id), String(msg.data));
    if (msg.type === 'shell-input') return shells.input(String(msg.id), String(msg.data));
    if (msg.type === 'shell-resize') return shells.resize(String(msg.id), Number(msg.cols), Number(msg.rows));
    if (msg.type === 'tool-term-resize') return tools.loginResize(String(msg.id), Number(msg.cols), Number(msg.rows));
    try {
      const rt = runtime(msg.projectId);
      const agent = rt.agents[msg.role];
      if (msg.type === 'pty-input') agent?.write(msg.data);
      else if (msg.type === 'pty-resize') {
        if (msg.cols >= 20 && msg.rows >= 5) rt.termSize[msg.role] = { cols: msg.cols, rows: msg.rows };
        agent?.resize(msg.cols, msg.rows);
      }
      else if (msg.type === 'pty-attach') {
        const out: ServerMessage = { type: 'pty-reset', projectId: msg.projectId, role: msg.role, data: agent?.buffer() ?? '', ...(agent?.screenSize() ?? {}) };
        ws.send(JSON.stringify(out));
      }
    } catch {}
  });
  ws.send(JSON.stringify({ type: 'projects', projects: db.projects.list() } satisfies ServerMessage));
  ws.send(JSON.stringify({ type: 'global', settings: db.globalSettings.get(), caffeinated: caffeinated() } satisfies ServerMessage));
  ws.send(JSON.stringify({ type: 'update', state: updateState() } satisfies ServerMessage));
  ws.send(JSON.stringify({ type: 'usage', usage: usageView() } satisfies ServerMessage));
  ws.send(JSON.stringify({ type: 'watchdog', state: watchdogState() } satisfies ServerMessage));
  ws.send(JSON.stringify({ type: 'release', view: releaseView() } satisfies ServerMessage));
});

bus.on('message', (msg: ServerMessage) => {
  // A sign-in terminal just finished: the 10-minute inbox cache may still say "not logged in" for a CLI
  // whose credentials were updated in that terminal. The next inbox read must ask the CLI again.
  if (msg.type === 'tool-term-exit') loginCache = null;
  const data = JSON.stringify(msg);
  for (const ws of clients) if (ws.readyState === ws.OPEN) ws.send(data);
});

// ---------------- boot ----------------

db.subagents.closeStale();
// tool calls "running" when the previous daemon stopped never finished
db.chat.closeRunning(null, null);
{
  const moved = migrateUserSkills();
  if (moved) console.log(`[skills] moved ${moved} user skill(s) out of the repository into ${USER_SKILLS_DIR}`);
}
startProcessWatch();
startMetrics();
startUsage();
startWatchdog();
startReleaseCheck();
telegram.startTelegram();
{
  const n = db.backfillCriteriaTicks(tickCriteria);
  if (n) console.log(`[selfdrive] ticked the acceptance checklists of ${n} done task(s) from their verdicts`);
}
startReports();
mesh.startMesh(app, onUpgrade);
mail.onDeliver((projectId, t, it) => runtime(projectId).deliverMail(t, it));
// mailbox items the other machine missed (it was off): try again every minute
setInterval(() => void mail.flushOutbox().catch((e) => console.error('[mail]', e.message)), Number(process.env.SELFDRIVE_OUTBOX_MS) || 60_000).unref(); // env: tests only
// shared projects: fetch origin every few minutes and report branch changes (server/shared.ts)
setInterval(() => {
  for (const p of db.projects.list())
    // only the main machine watches: one thread per branch, not one per machine
    if (shared.links(p.id).length && shared.isMain(p.id))
      void shared
        .scanBranches(p)
        .then((ev) => ev.length && runtime(p.id).onBranchEvents(ev))
        .catch((e) => console.error('[shared]', e.message));
}, 3 * 60_000).unref();
onAnyAgentStatus(() => updateCaffeinate());

server.listen(PORT, HOST, () => {
  const uiPort = IS_PROD ? PORT : WEB_DEV_PORT;
  console.log(`\n  SelfDrive daemon on ${BASE_URL}`);
  const firstRun = auth.setupCode();
  if (firstRun) console.log(`  ${t('İlk kurulum (parolayı belirlemek için, yalnızca bu makinede aç):')} ${BASE_URL}/#setup=${firstRun}`);
  console.log(`  Open: http://127.0.0.1:${uiPort}/${auth.isConfigured() ? '' : '  (first visit: set the password)'}\n`);
  updateCaffeinate();
  writeLocalFiles(PORT);
  // A valid restart plan decides which projects come back; auto-resume is the fallback when there is no plan
  // to resume — including a stale or unreadable one, which must not silently disable the fallback.
  void (async () => {
    let resumed = false;
    try {
      resumed = await resumeAfterRestart();
    } catch (e: any) {
      console.error('[safe-restart]', e);
    }
    if (!resumed && db.globalSettings.get().autoResume)
      for (const p of db.projects.list().filter((x) => x.running)) {
        console.log(`  resuming ${p.name}`);
        void runtime(p.id).run().catch((e) => console.error('[resume]', e));
      }
  })();
});

let shuttingDown = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, async () => {
    if (shuttingDown) process.exit(1);
    shuttingDown = true;
    console.log('\n[selfdrive] stopping agents…');
    telegram.stopTelegram();
    removeLocalFiles();
    shells.closeAll();
    await disposeAll();
    process.exit(0);
  });
