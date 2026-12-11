import { execFile } from 'node:child_process';
import { browserMcp } from '../browserMcp.ts';
import { randomUUID } from 'node:crypto';
import { accessSync, constants, existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { ADAPTERS_FILE, HOOK_DIR } from '../config.ts';
import { TOOLS_BIN } from '../tools.ts';
import { AcpAgent } from '../agents/acp.ts';
import type { AgentHost, AgentRuntime } from '../agents/base.ts';
import { ClaudeStreamAgent } from '../agents/claudeStream.ts';
import { CodexAppServerAgent } from '../agents/codexAppServer.ts';
import { PtyAgent } from '../agents/pty.ts';
import { JsonRpcProcess } from '../jsonrpc.ts';
import type { AdapterInfo, AgentConfig, ModelOption, PermissionOption, View } from '../types.ts';
import { t } from '../i18n.ts';
import { CLAUDE_PERMISSIONS, claudeCommonArgs, claudeHookSettings, claudeSessionArgs } from './claudeShared.ts';
import { CODEX_PERMISSIONS, codexPermission, toml } from './codexShared.ts';
import { codexGuardArgs, guardEnv } from '../codexGuard.ts';

const run = promisify(execFile);

/**
 * One entry per CLI agent SelfDrive can drive. Adding an app = adding an AdapterDef here,
 * or (without code) an ACP/terminal entry in ~/.selfdrive/adapters.json.
 */
export interface AdapterDef {
  id: string;
  name: string;
  command: string;
  views: View[];
  permissions: PermissionOption[];
  defaultPermission: string;
  efforts: string[];
  custom?: boolean;
  models(bin: string): Promise<ModelOption[]>;
  create(view: View, host: AgentHost, config: AgentConfig, bin: string): AgentRuntime;
}

// ---------- binary lookup ----------

// SelfDrive's own tools folder first among the extras (server/tools.ts installs agent CLIs there).
const EXTRA_PATHS = [TOOLS_BIN, join(homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.bun/bin'), join(homedir(), '.opencode/bin')];

export function resolveBin(command: string): string | null {
  if (command.includes('/')) {
    // An explicit path is still a command: a plain file (or a directory) is not a binary we can spawn.
    try {
      if (statSync(command).isFile()) {
        accessSync(command, constants.X_OK);
        return resolve(command);
      }
    } catch {}
    return null;
  }
  for (const dir of [...(process.env.PATH ?? '').split(delimiter), ...EXTRA_PATHS]) {
    if (!dir) continue;
    const p = join(dir, command);
    try {
      accessSync(p, constants.X_OK);
      return p;
    } catch {}
  }
  return null;
}

async function version(bin: string): Promise<string | null> {
  try {
    const { stdout } = await run(bin, ['--version'], { timeout: 8000 });
    return stdout.trim().split('\n')[0] ?? null;
  } catch {
    return null;
  }
}

// ---------- built-in adapters ----------

const claude: AdapterDef = {
  id: 'claude',
  name: 'Claude Code',
  command: 'claude',
  views: ['terminal', 'chat'],
  permissions: CLAUDE_PERMISSIONS,
  defaultPermission: 'acceptEdits',
  efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  async models() {
    // Claude Code has no model-list command; aliases follow the latest release of each family.
    return [
      { id: 'fable', label: 'Fable (latest)' },
      { id: 'opus', label: 'Opus (latest)' },
      { id: 'sonnet', label: 'Sonnet (latest)' },
      { id: 'haiku', label: 'Haiku (latest)' },
      { id: 'claude-fable-5-2', label: 'claude-fable-5-2' },
      { id: 'claude-opus-5-5', label: 'claude-opus-5-5' },
      { id: 'claude-sonnet-5-5', label: 'claude-sonnet-5-5' },
      { id: 'claude-haiku-5-5', label: 'claude-haiku-5-5' },
    ];
  },
  create(view, host, config, bin) {
    if (view === 'chat') return new ClaudeStreamAgent(host, config, bin);
    const session = claudeSessionArgs(host, randomUUID());
    return new PtyAgent(host, config, {
      cmd: bin,
      args: [...claudeCommonArgs(host, config), '--settings', JSON.stringify(claudeHookSettings(host.hookUrl, { lifecycle: true })), ...session],
      completion: 'claude-hooks',
      compactCommand: '/compact',
    });
  },
};

/** Decode one TOML basic string. JSON.parse covers most escapes but rejects TOML's eight-digit \U escape. */
function tomlBasicString(raw: string): string | null {
  if (raw.length < 2 || raw[0] !== '"' || raw[raw.length - 1] !== '"') return null;
  let out = '';
  for (let i = 1; i < raw.length - 1; i++) {
    const c = raw[i];
    if (c === '\n' || c === '\r') return null;
    if (c !== '\\') {
      out += c;
      continue;
    }
    const e = raw[++i];
    if (e === undefined) return null;
    if (e === 'b') out += '\b';
    else if (e === 't') out += '\t';
    else if (e === 'n') out += '\n';
    else if (e === 'f') out += '\f';
    else if (e === 'r') out += '\r';
    else if (e === '"') out += '"';
    else if (e === '\\') out += '\\';
    else if (e === 'u' || e === 'U') {
      const digits = e === 'u' ? 4 : 8;
      const hex = raw.slice(i + 1, i + 1 + digits);
      if (!new RegExp(`^[0-9a-fA-F]{${digits}}$`).test(hex)) return null;
      const cp = parseInt(hex, 16);
      if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return null;
      out += String.fromCodePoint(cp);
      i += digits;
    } else return null;
  }
  return out;
}

/** Parse a TOML array of strings: both basic (") and literal (') strings are valid config.toml. */
function tomlStringArray(raw: string): string[] | null {
  const src = raw.trim();
  if (!src.startsWith('[') || !src.endsWith(']')) return null;
  const body = src.slice(1, -1).trim();
  if (!body) return [];
  const out: string[] = [];
  let pos = 0;
  while (pos < body.length) {
    while (/\s/.test(body[pos] ?? '')) pos++;
    if (pos >= body.length) break;
    const quote = body[pos];
    let i = pos + 1;
    let value: unknown;
    if (quote === "'") {
      const end = body.indexOf("'", i);
      if (end < 0) return null;
      value = body.slice(i, end);
      i = end + 1;
    } else if (quote === '"') {
      const start = pos;
      let escaped = false;
      for (; i < body.length; i++) {
        const ch = body[i];
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') break;
      }
      if (i >= body.length) return null;
      value = tomlBasicString(body.slice(start, i + 1));
      if (value === null) return null;
      i++;
    } else return null;
    if (typeof value !== 'string') return null;
    out.push(value);
    while (/\s/.test(body[i] ?? '')) i++;
    if (i < body.length && body[i] !== ',') return null;
    pos = i < body.length ? i + 1 : i;
  }
  return out;
}

/** TOML comments are not data: a ']' in a comment must not end an array or reach the string-array parser. */
function stripTomlComments(text: string): string {
  let quote: '"' | "'" | null = null;
  let escaped = false;
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote === '"') {
      out += c;
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') quote = null;
    } else if (quote === "'") {
      out += c;
      if (c === "'") quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
      out += c;
    } else if (c === '#') {
      while (i < text.length && text[i] !== '\n') i++;
      if (i < text.length) out += '\n';
    } else out += c;
  }
  return out;
}

/** The user's own `notify` from ~/.codex/config.toml (e.g. Codex Computer Use), so SelfDrive can chain it instead of replacing it. */
function userCodexNotify(): string[] {
  try {
    const text = stripTomlComments(readFileSync(join(homedir(), '.codex', 'config.toml'), 'utf8'));
    const m = text.match(/^notify\s*=\s*\[/m);
    if (!m || m.index === undefined) return [];
    // Find the array's real end: a quoted command or path may legitimately contain ']'.
    const open = m.index + m[0].length - 1;
    let quote: '"' | "'" | null = null;
    let escaped = false;
    for (let i = open + 1; i < text.length; i++) {
      const c = text[i];
      if (quote === '"') {
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === '"') quote = null;
      } else if (quote === "'") {
        if (c === "'") quote = null;
      } else if (c === '"' || c === "'") quote = c;
      else if (c === ']') return tomlStringArray(text.slice(open, i + 1)) ?? [];
    }
    return [];
  } catch {
    return [];
  }
}

let codexModelCache: { at: number; models: ModelOption[] } | null = null;

const codex: AdapterDef = {
  id: 'codex',
  name: 'Codex',
  command: 'codex',
  views: ['chat', 'terminal'],
  permissions: CODEX_PERMISSIONS,
  defaultPermission: 'auto',
  efforts: ['minimal', 'low', 'medium', 'high', 'xhigh'],
  async models(bin) {
    if (codexModelCache && Date.now() - codexModelCache.at < 10 * 60_000) return codexModelCache.models;
    const rpc = new JsonRpcProcess(bin, ['app-server'], { cwd: homedir(), strict: false });
    try {
      await rpc.request('initialize', { clientInfo: { name: 'selfdrive', title: null, version: '0.1.0' }, capabilities: null }, 15000);
      rpc.notify('initialized');
      const res = await rpc.request('model/list', {}, 15000);
      const models: ModelOption[] = (res?.data ?? [])
        .filter((m: any) => !m.hidden)
        .map((m: any) => ({
          id: m.model ?? m.id,
          label: m.displayName ?? m.id,
          isDefault: !!m.isDefault,
          efforts: (m.supportedReasoningEfforts ?? []).map((e: any) => (typeof e === 'string' ? e : e.reasoningEffort ?? e.effort)).filter(Boolean),
        }));
      codexModelCache = { at: Date.now(), models };
      return models;
    } catch {
      return [];
    } finally {
      rpc.kill();
    }
  },
  create(view, host, config, bin) {
    if (view === 'chat') return new CodexAppServerAgent(host, config, bin);
    // A terminal Codex has no approval hook we can answer from the UI: unattended, it must never stop to ask.
    let permission = config.permission;
    let perm = codexPermission(permission);
    if (host.autoApprove && permission === 'read-only') {
      // still read-only, it just never stops to ask (what it would ask for is refused)
      perm = { approval: 'never', sandbox: 'read-only' };
      host.onEvent('agent', `${host.role}: full-auto, so Codex runs with "read-only, never ask"`);
    } else if (host.autoApprove && permission === 'auto') {
      permission = 'full-auto';
      perm = codexPermission(permission);
      host.onEvent('agent', `${host.role}: full-auto, so Codex runs with "workspace write, never ask"`);
    }
    const args: string[] = [];
    if (host.session?.resumable) args.push('resume', host.session.sessionId);
    args.push('-C', host.project.path);
    if (config.model) args.push('-m', config.model);
    if (config.effort) args.push('-c', `model_reasoning_effort=${toml(config.effort)}`);
    if (permission === 'bypass') args.push('--dangerously-bypass-approvals-and-sandbox');
    else args.push('-a', perm.approval, '-s', perm.sandbox);
    args.push(
      '-c',
      `mcp_servers.selfdrive.url=${toml(host.mcpUrl)}`,
      ...((b) => (b ? ['-c', `mcp_servers.playwright.command=${toml(b.command)}`, '-c', `mcp_servers.playwright.args=${toml(b.args)}`, '-c', `mcp_servers.playwright.env.PATH=${toml(b.env.PATH)}`] : []))(browserMcp()),
      '-c',
      `project_doc_fallback_filenames=${toml(['CLAUDE.md'])}`,
      '-c',
      `notify=${toml(['node', join(HOOK_DIR, 'codex-notify.mjs'), `${host.hookUrl}/codex-notify`, ...userCodexNotify()])}`,
      '-c',
      `developer_instructions=${toml(host.systemPrompt)}`,
      ...codexGuardArgs(),
    );
    return new PtyAgent(host, config, { cmd: bin, args, env: guardEnv(host.hookUrl), completion: 'codex-notify', compactCommand: '/compact', rollout: true });
  },
};

const opencode: AdapterDef = {
  id: 'opencode',
  name: 'opencode',
  command: 'opencode',
  views: ['chat', 'terminal'],
  permissions: [
    { id: 'build', label: 'Derle (tüm araçlar)' },
    { id: 'plan', label: 'Planla (yalnızca okuma)' },
  ],
  defaultPermission: 'build',
  efforts: [],
  async models(bin) {
    try {
      const { stdout } = await run(bin, ['models'], { timeout: 20000 });
      return stdout
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((id) => ({ id, label: id }));
    } catch {
      return [];
    }
  },
  create(view, host, config, bin) {
    if (view === 'chat') return new AcpAgent(host, config, bin, ['acp']);
    const args = config.model ? ['-m', config.model] : [];
    return new PtyAgent(host, config, { cmd: bin, args, completion: 'quiet', compactCommand: '/compact' });
  },
};

// ---------- user-defined adapters (~/.selfdrive/adapters.json) ----------

interface CustomAdapterSpec {
  id: string;
  name?: string;
  /** ACP launch, e.g. { "command": "gemini", "args": ["--experimental-acp"] } */
  acp?: { command: string; args?: string[] };
  /** Terminal launch; "{model}" in args is replaced, args containing it are dropped when no model is set. */
  terminal?: { command: string; args?: string[]; quietMs?: number };
  models?: string[];
  permissions?: { id: string; label: string; dangerous?: boolean }[];
}

function loadCustom(): AdapterDef[] {
  if (!existsSync(ADAPTERS_FILE)) return [];
  let specs: CustomAdapterSpec[];
  try {
    specs = JSON.parse(readFileSync(ADAPTERS_FILE, 'utf8'));
    if (!Array.isArray(specs)) throw new Error('expected an array of adapters');
  } catch (err: any) {
    console.error(`[selfdrive] ${ADAPTERS_FILE}: ${err.message}`);
    return [];
  }
  // A hand-written adapters.json is only checked here (the read/parse guard above cannot see the shape). An
  // entry whose runner has no usable `command` must be dropped, and a view must only be offered when its own
  // runner has one: `command: undefined` otherwise reaches resolveBin() — from adapterInfo() for the whole
  // adapter list, and from create() for an agent that is starting — and throws, taking the agent UI down.
  const usable = (r: { command?: string } | undefined) => typeof r?.command === 'string' && r.command.trim().length > 0;
  return specs
    .filter((s) => s.id && (usable(s.acp) || usable(s.terminal)))
    .map((s) => {
      const views: View[] = [];
      if (usable(s.acp)) views.push('chat');
      if (usable(s.terminal)) views.push('terminal');
      // Hand-written adapters.json can put any JSON value here. A malformed permission entry must not take
      // down /adapters (which maps every permission to a label), so keep only usable string id/label pairs.
      const perms = Array.isArray(s.permissions)
        ? s.permissions.filter((p): p is NonNullable<CustomAdapterSpec['permissions']>[number] => !!p && typeof p.id === 'string' && typeof p.label === 'string')
        : [];
      const usablePerms = perms.length ? perms : [{ id: 'default', label: 'Default' }];
      return {
        id: s.id,
        name: s.name ?? s.id,
        command: usable(s.acp) ? s.acp!.command : s.terminal!.command,
        views,
        permissions: usablePerms,
        defaultPermission: usablePerms[0].id,
        efforts: [],
        custom: true,
        async models() {
          // Hand-written adapters.json can put any JSON value here. A malformed optional field must not take
          // down /adapters (which builds every adapter's model list), so keep only usable string ids.
          const ids = Array.isArray(s.models) ? s.models.filter((id): id is string => typeof id === 'string') : [];
          return ids.map((id) => ({ id, label: id }));
        },
        create(view, host, config, bin) {
          if (view === 'chat' && s.acp) {
            // Hand-written adapters.json can put any JSON value here; only string args can be spawned.
            const args = Array.isArray(s.acp.args) ? s.acp.args.filter((a): a is string => typeof a === 'string') : [];
            return new AcpAgent(host, config, resolveBin(s.acp.command) ?? bin, args);
          }
          const t = s.terminal!;
          const model = config.model;
          // Hand-written adapters.json can put any JSON value here. Only string args can be spawned, and a
          // malformed entry must not crash agent creation before the CLI has a chance to start.
          const rawArgs = Array.isArray(t.args) ? t.args.filter((a): a is string => typeof a === 'string') : [];
          const args = rawArgs.flatMap((a) => (a.includes('{model}') ? (model ? [a.replaceAll('{model}', () => model)] : []) : [a]));
          return new PtyAgent(host, config, { cmd: resolveBin(t.command) ?? t.command, args, completion: 'quiet', quietMs: t.quietMs });
        },
      } satisfies AdapterDef;
    });
}

export function adapters(): AdapterDef[] {
  return [claude, codex, opencode, ...loadCustom()];
}

export function getAdapter(id: string): AdapterDef | null {
  return adapters().find((a) => a.id === id) ?? null;
}

/**
 * Permission labels travel to the browser as data, so they bypass the translation call sites and were never
 * translated. The built-in labels are the Turkish source text; each one is named here as a literal so the
 * extractor collects it, and translated per request (the language is per request, not per module).
 * A custom adapter's own label is not ours to translate and is shown as given.
 */
function permLabel(label: string): string {
  switch (label) {
    case 'Her defasında sor':
      return t('Her defasında sor');
    case 'Düzenlemeleri kabul et':
      return t('Düzenlemeleri kabul et');
    case 'Yalnızca plan':
      return t('Yalnızca plan');
    case 'Otomatik (sınıflandırıcı)':
      return t('Otomatik (sınıflandırıcı)');
    case 'Sorma (listede olmayanı reddet)':
      return t('Sorma (listede olmayanı reddet)');
    case 'İzinleri atla':
      return t('İzinleri atla');
    case 'Yalnızca okuma (sor)':
      return t('Yalnızca okuma (sor)');
    case 'Çalışma alanına yaz, gerekince sor':
      return t('Çalışma alanına yaz, gerekince sor');
    case 'Çalışma alanına yaz, hiç sorma':
      return t('Çalışma alanına yaz, hiç sorma');
    case 'Onayları ve korumalı alanı atla':
      return t('Onayları ve korumalı alanı atla');
    case 'Derle (tüm araçlar)':
      return t('Derle (tüm araçlar)');
    case 'Planla (yalnızca okuma)':
      return t('Planla (yalnızca okuma)');
    default:
      return label;
  }
}

export async function adapterInfo(): Promise<AdapterInfo[]> {
  return Promise.all(
    adapters().map(async (a) => {
      const bin = resolveBin(a.command);
      const [ver, models] = bin ? await Promise.all([version(bin), a.models(bin)]) : [null, []];
      return {
        id: a.id,
        name: a.name,
        installed: !!bin,
        version: ver,
        views: a.views,
        models,
        permissions: a.permissions.map((p) => ({ ...p, label: permLabel(p.label) })),
        defaultPermission: a.defaultPermission,
        efforts: a.efforts,
        custom: !!a.custom,
      };
    }),
  );
}
