import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import * as db from './db.ts';
import * as mesh from './mesh.ts';
import { t } from './i18n.ts';

/**
 * A project from a git URL, on the machine on screen: clone into its projects folder. A server usually needs its
 * own SSH key on the repository (a deploy key with write access, so its agents can push their branches): the key is
 * shown, or created once, here. Host keys: the first one seen is accepted (accept-new) and a changed one refused.
 */
const run = promisify(execFile);
export const GIT_ENV = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes -o ConnectTimeout=15 -o StrictHostKeyChecking=accept-new',
};

const SSH = join(homedir(), '.ssh');
const KEYS = ['id_ed25519', 'id_ecdsa', 'id_rsa'];

export function sshKey(): { publicKey: string | null; file: string | null; user: string } {
  for (const k of KEYS) {
    const f = join(SSH, `${k}.pub`);
    if (existsSync(f)) return { publicKey: readFileSync(f, 'utf8').trim(), file: f, user: process.env.USER ?? homedir() };
  }
  return { publicKey: null, file: null, user: process.env.USER ?? homedir() };
}

/** Create ~/.ssh/id_ed25519 when the machine has no key at all (never replaces one). */
export async function createSshKey() {
  const existing = sshKey();
  if (existing.publicKey) return existing;
  mkdirSync(SSH, { recursive: true, mode: 0o700 });
  // A private key whose .pub is missing (an interrupted keygen, a cleanup) still has a valid public half.
  // Generating over it prompts to overwrite and aborts; derive the .pub instead and never replace the private.
  for (const k of KEYS) {
    const priv = join(SSH, k);
    if (!existsSync(priv)) continue;
    const { stdout } = await run('ssh-keygen', ['-y', '-f', priv], { timeout: 10_000 });
    writeFileSync(`${priv}.pub`, stdout.trim() + '\n', { mode: 0o644 });
    return sshKey();
  }
  const name = mesh.node().name.replace(/[^\w.-]+/g, '-').toLowerCase();
  await run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', `selfdrive@${name}`, '-f', join(SSH, 'id_ed25519')], { timeout: 20_000 });
  return sshKey();
}

/** The folder name a URL gives: git@github.com:acme/app.git → app */
export const nameFromUrl = (url: string) =>
  url
    .trim()
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
    .split(/[/:]/)
    .pop()
    ?.replace(/[^\w.-]+/g, '-') || 'proje';

export async function clone(url: string, dest: string) {
  if (url.trim().startsWith('-') || !/^(https?:\/\/|ssh:\/\/|git@|[\w.-]+@[\w.-]+:)/.test(url.trim())) throw new Error(t('Git adresi anlaşılamadı (https://… ya da git@host:kullanıcı/depo.git)'));
  if (existsSync(dest)) throw new Error(t('Bu adla bir klasör zaten var: {path}', { path: dest }));
  try {
    await run('git', ['clone', '--quiet', '--', url.trim(), dest], { timeout: 15 * 60_000, env: GIT_ENV, maxBuffer: 10 * 1024 * 1024 });
  } catch (e: any) {
    const msg = String(e.stderr || e.message);
    if (/Permission denied \(publickey\)|Could not read from remote repository|Authentication failed|could not read Username|terminal prompts disabled|Repository not found/i.test(msg))
      throw new Error(
        t('Depoya erişilemedi: bu makinenin depoya erişim izni yok. Aşağıdaki SSH anahtarını depoya ekle (GitHub: Settings → Deploy keys → Add, "Allow write access" işaretli) ve SSH adresini (git@…) kullan.'),
      );
    if (/Host key verification failed/i.test(msg)) throw new Error(t('Sunucunun anahtarı daha önce görülenden farklı (known_hosts); güvenlik için klonlanmadı.'));
    throw new Error(t('git clone olmadı: {error}', { error: msg.trim().split('\n').slice(-2).join(' ') }));
  }
}

// ---------------- access granted by the main machine (GitHub, through its gh login) ----------------

/** owner/repo of a GitHub URL (ssh, scp-like or https), else null. */
export function githubRepo(url: string): { owner: string; repo: string } | null {
  const m = url.trim().match(/^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i);
  return m ? { owner: m[1], repo: m[2] } : null;
}
const keyName = (o: string, r: string) => `sd_github_${o}_${r}`.replace(/[^\w.-]/g, '_').toLowerCase();
// Owner/repo names may themselves contain '-', so joining them with '-' alone is ambiguous.
// Plain names keep their familiar alias; names that can collide get a length prefix that makes the split unique.
const hostAlias = (o: string, r: string) => {
  if (!/[-_]/.test(o) && !/[-_]/.test(r)) return `sd-github-${o}-${r}`.toLowerCase();
  return `sd-github-${o.length}-${o}-${r}`.replace(/[^\w.-]/g, '-').toLowerCase();
};

/**
 * This machine (the one that will clone): its own key for this one repository (GitHub allows a deploy key on one
 * repository only) and an ssh host alias that uses it. Returns what the granting machine needs.
 */
export async function repoKey(url: string) {
  const gh = githubRepo(url);
  if (!gh) throw new Error(t('Otomatik erişim yalnızca GitHub depolarında'));
  mkdirSync(SSH, { recursive: true, mode: 0o700 });
  const key = join(SSH, keyName(gh.owner, gh.repo));
  if (!existsSync(`${key}.pub`))
    await run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', `selfdrive@${mesh.node().name.replace(/[^\w.-]+/g, '-')}:${gh.owner}/${gh.repo}`, '-f', key], { timeout: 20_000 });
  const alias = hostAlias(gh.owner, gh.repo);
  const cfg = join(SSH, 'config');
  const cur = existsSync(cfg) ? readFileSync(cfg, 'utf8') : '';
  if (!cur.includes(`Host ${alias}\n`))
    appendFileSync(
      cfg,
      `${cur && !cur.endsWith('\n') ? '\n' : ''}\n# selfdrive: ${gh.owner}/${gh.repo}\nHost ${alias}\n  HostName github.com\n  User git\n  IdentityFile ${key}\n  IdentitiesOnly yes\n  StrictHostKeyChecking accept-new\n`,
      { mode: 0o600 },
    );
  return {
    repo: `${gh.owner}/${gh.repo}`,
    publicKey: readFileSync(`${key}.pub`, 'utf8').trim(),
    cloneUrl: `git@${alias}:${gh.owner}/${gh.repo}.git`,
    title: `SelfDrive · ${mesh.node().name}`,
  };
}

/** The machine the user sits at: is its gh signed in to GitHub? */
export async function ghStatus(): Promise<{ available: boolean; detail: string }> {
  try {
    const { stdout, stderr } = await run('gh', ['auth', 'status', '--hostname', 'github.com'], { timeout: 10_000 });
    return { available: true, detail: `${stdout}${stderr}`.split('\n').find((l) => /Logged in/.test(l))?.trim() ?? '' };
  } catch (e: any) {
    return { available: false, detail: e.code === 'ENOENT' ? t('gh kurulu değil') : t('gh ile GitHub\'a giriş yapılmamış') };
  }
}

/** Add a write deploy key to owner/repo with this machine's gh login; a key already there counts as done. */
export async function grant(repo: string, publicKey: string, title: string) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(t('depo adı anlaşılamadı'));
  if (!/^(?:ssh-(?:ed25519|rsa)|ecdsa-sha2-nistp(?:256|384|521)) [A-Za-z0-9+/=]+/.test(publicKey)) throw new Error(t('geçersiz anahtar'));
  const tmp = join(tmpdir(), `sd-deploy-key-${process.pid}-${Date.now()}.pub`);
  writeFileSync(tmp, `${publicKey}\n`);
  try {
    await run('gh', ['repo', 'deploy-key', 'add', tmp, '--allow-write', '--title', title.slice(0, 60), '-R', repo], { timeout: 30_000 });
    return { added: true };
  } catch (e: any) {
    const msg = String(e.stderr || e.message);
    if (/already in use|already exists/i.test(msg)) return { added: false };
    if (/HTTP 404|Could not resolve/i.test(msg)) throw new Error(t('{repo} bulunamadı ya da bu GitHub hesabının yönetici izni yok', { repo }));
    if (/HTTP 403|admin/i.test(msg)) throw new Error(t('{repo} için deploy key eklemeye iznin yok (depo yöneticisi olmalısın)', { repo }));
    throw new Error(`gh: ${msg.trim().split('\n').slice(-1)[0]}`);
  } finally {
    rmSync(tmp, { force: true });
  }
}

// ---------------- what this machine granted, so it can take it back ----------------

export interface Grant {
  peerId: string | null;
  /** Every holder of this one repo/key grant; older records only have `peerId`. */
  peerIds?: (string | null)[];
  repo: string;
  publicKey: string;
  title: string;
  at: number;
}
const GRANTS = 'gitGrants';
const holders = (g: Grant): (string | null)[] => g.peerIds ?? [g.peerId];
const sameGrant = (a: Grant, b: Grant) => a.repo === b.repo && a.publicKey === b.publicKey;
export const grants = (peerId?: string) => (db.kv.get<Grant[]>(GRANTS) ?? []).filter((g) => !peerId || holders(g).includes(peerId));
export function rememberGrant(g: Grant) {
  const all = db.kv.get<Grant[]>(GRANTS) ?? [];
  const existing = all.find((x) => sameGrant(x, g));
  const peerIds = [...new Set([...(existing ? holders(existing) : []), ...holders(g)])];
  const next: Grant = { ...g, peerId: peerIds[0] ?? null, peerIds };
  db.kv.set(GRANTS, [...all.filter((x) => !sameGrant(x, g)), next]);
}

/** Remove the deploy keys this machine added for a paired machine (when it is removed). Returns what happened per repo. */
export async function revokeGrants(peerId: string) {
  const out: { repo: string; ok: boolean; error?: string }[] = [];
  for (const g of grants(peerId)) {
    const remaining = holders(g).filter((id) => id !== peerId);
    if (remaining.length) {
      // One GitHub deploy key can serve several peers: keep it until the last holder goes away.
      const all = db.kv.get<Grant[]>(GRANTS) ?? [];
      db.kv.set(GRANTS, all.map((x) => (sameGrant(x, g) ? { ...x, peerId: remaining[0] ?? null, peerIds: remaining } : x)));
      out.push({ repo: g.repo, ok: true });
      continue;
    }
    try {
      const { stdout } = await run('gh', ['repo', 'deploy-key', 'list', '-R', g.repo, '--json', 'id,key'], { timeout: 20_000 });
      const body = g.publicKey.split(' ').slice(0, 2).join(' ');
      const hit = (JSON.parse(stdout || '[]') as { id: number; key: string }[]).find((k) => k.key.trim().startsWith(body));
      if (hit) await run('gh', ['repo', 'deploy-key', 'delete', String(hit.id), '-R', g.repo], { timeout: 20_000 });
      out.push({ repo: g.repo, ok: true });
    } catch (e: any) {
      out.push({ repo: g.repo, ok: false, error: String(e.stderr || e.message).trim().split('\n').slice(-1)[0] });
      continue;
    }
    db.kv.set(GRANTS, (db.kv.get<Grant[]>(GRANTS) ?? []).filter((x) => !sameGrant(x, g)));
  }
  return out;
}
