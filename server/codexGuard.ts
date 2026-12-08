import { homedir } from 'node:os';
import { join } from 'node:path';
import { HOOK_DIR } from './config.ts';
import { JsonRpcProcess } from './jsonrpc.ts';

/**
 * Codex runs a hook only once it is trusted (a hash of the hook's definition stored under hooks.state in the user's
 * ~/.codex/config.toml). The guard hook's command is fixed, so its hash is fixed: SelfDrive asks Codex for the hash
 * (hooks/list) and records trust for exactly that one hook, once. It never passes --dangerously-bypass-hook-trust,
 * which would also run hooks a repository brings along without review.
 */
export const GUARD_HOOK_COMMAND = `node '${join(HOOK_DIR, 'guard.mjs')}'`;
export const GUARD_HOOK_TOML = `hooks.PreToolUse=[{matcher="*",hooks=[{type="command",command=${JSON.stringify(GUARD_HOOK_COMMAND)},timeout=15}]}]`;

export const codexGuardArgs = () => ['-c', GUARD_HOOK_TOML];
export const guardEnv = (hookUrl: string) => ({ SELFDRIVE_GUARD_URL: `${hookUrl}/guard` });

let trusted: Promise<boolean> | null = null;

/** Make sure Codex trusts the guard hook; resolves to whether it does. Cached for the daemon's life once it succeeds. */
export function ensureCodexGuardTrust(bin: string, log: (msg: string) => void = () => {}): Promise<boolean> {
  if (trusted) return trusted;
  trusted = (async () => {
    const rpc = new JsonRpcProcess(bin, ['app-server', ...codexGuardArgs()], { cwd: homedir(), strict: false });
    try {
      await rpc.request('initialize', { clientInfo: { name: 'selfdrive', title: null, version: '0.1.0' }, capabilities: null }, 15000);
      rpc.notify('initialized');
      const find = async () => {
        const res = await rpc.request('hooks/list', { cwds: [homedir()] }, 15000);
        return (res?.data ?? []).flatMap((d: any) => d.hooks ?? []).find((h: any) => h.source === 'sessionFlags' && h.command === GUARD_HOOK_COMMAND);
      };
      const hook = await find();
      if (!hook) throw new Error('guard hook not listed by Codex');
      if (hook.trustStatus === 'trusted' || hook.trustStatus === 'managed') return true;
      await rpc.request('config/value/write', { keyPath: 'hooks.state', value: { [hook.key]: { trusted_hash: hook.currentHash } }, mergeStrategy: 'upsert' }, 15000);
      log(`Codex: trusted SelfDrive's guard hook (${hook.currentHash.slice(0, 19)}…) in ~/.codex/config.toml`);
      return true;
    } catch (err: any) {
      log(`Codex: could not set up the destructive-command guard hook: ${err?.message ?? err}`);
      trusted = null;
      return false;
    } finally {
      rpc.kill();
    }
  })();
  return trusted;
}
