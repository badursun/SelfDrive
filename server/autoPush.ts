import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { t } from './i18n.ts';
import type { Project } from './types.ts';

const run = promisify(execFile);

/**
 * Bekçi's backup push: commits that sit only on this machine are lost with the machine. When a project turns it on,
 * the current branch is pushed to its upstream once `every` commits are waiting. Never force, never pull or merge
 * (that would touch the agents' working tree), never a branch without an upstream, and never when the waiting
 * commits add a file that looks like a secret.
 */
export const SECRET_FILE = /(^|\/)(\.env(\.(?!example$|sample$|template$|dist$)[\w.-]+)?|[^/]*\.(pem|key|p12|pfx|keystore|jks)|id_(rsa|ed25519|ecdsa|dsa)|credentials\.json|service-account[^/]*\.json|\.npmrc|\.pypirc|\.netrc)$/i;

export interface PushResult {
  level: 'ok' | 'watch' | 'alert';
  /** Something happened worth telling (a push, a refusal); null = nothing to do. */
  text: string | null;
  /** Commits waiting after this check. */
  ahead: number;
  branch: string | null;
}

async function git(cwd: string, args: string[], timeout = 20_000) {
  const { stdout } = await run('git', args, {
    cwd,
    timeout,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout.trim();
}

/** Last HEAD a push failed or was refused for, per project: no retry until HEAD moves (or an hour passes). */
const lastRefused = new Map<string, { head: string; at: number }>();

export async function autoPushProject(p: Project, now = Date.now()): Promise<PushResult> {
  const every = p.settings.autoPush.every;
  const cwd = p.path;
  let branch: string;
  try {
    branch = await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  } catch {
    return { level: 'ok', text: null, ahead: 0, branch: null };
  }
  if (branch === 'HEAD') return { level: 'watch', text: null, ahead: 0, branch: null };
  let upstream: string;
  try {
    upstream = await git(cwd, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  } catch {
    // no upstream: nothing to push to (branch null tells the UI why)
    return { level: 'watch', text: null, ahead: 0, branch: null };
  }
  const ahead = Number(await git(cwd, ['rev-list', '--count', '@{u}..HEAD']).catch(() => '0')) || 0;
  if (ahead < every) return { level: 'ok', text: null, ahead, branch };
  const head = await git(cwd, ['rev-parse', 'HEAD']);
  const refused = lastRefused.get(p.id);
  if (refused && refused.head === head && now - refused.at < 3600_000) return { level: 'alert', text: null, ahead, branch };

  const files = (await git(cwd, ['log', '--name-only', '--format=', '--diff-filter=AMR', '@{u}..HEAD']).catch(() => '')).split('\n').filter(Boolean);
  const secrets = files.filter((f) => SECRET_FILE.test(f));
  if (secrets.length) {
    lastRefused.set(p.id, { head, at: now });
    return { level: 'alert', ahead, branch, text: t('{project}: {n} commit gönderilmedi; sır gibi görünen dosyalar ekliyorlar ({files}). Kontrol edip elle gönder.', { project: p.name, n: ahead, files: secrets.slice(0, 5).join(', ') }) };
  }
  const slash = upstream.indexOf('/');
  const remote = upstream.slice(0, slash);
  const target = upstream.slice(slash + 1);
  try {
    await git(cwd, ['push', '--porcelain', remote, `HEAD:refs/heads/${target}`], 120_000);
    lastRefused.delete(p.id);
    return { level: 'ok', ahead: 0, branch, text: t('{project}: {branch} dalındaki {n} commit {upstream} hedefine gönderildi', { project: p.name, branch, n: ahead, upstream }) };
  } catch (err: any) {
    lastRefused.set(p.id, { head, at: now });
    const why = String(err?.stderr || err?.message || err)
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('To ') && l !== 'Done')
      .slice(-2)
      .join(' ')
      .slice(0, 240);
    return { level: 'alert', ahead, branch, text: t('{project}: {n} commit {upstream} hedefine gönderilemedi: {why}', { project: p.name, n: ahead, upstream, why }) };
  }
}
