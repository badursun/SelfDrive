import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import * as mesh from './mesh.ts';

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
  if (sshKey().publicKey) return sshKey();
  mkdirSync(SSH, { recursive: true, mode: 0o700 });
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
  if (!/^(https?:\/\/|ssh:\/\/|git@|[\w.-]+@[\w.-]+:)/.test(url.trim())) throw new Error('Git adresi anlaşılamadı (https://… ya da git@host:kullanıcı/depo.git)');
  if (existsSync(dest)) throw new Error(`Bu adla bir klasör zaten var: ${dest}`);
  try {
    await run('git', ['clone', '--quiet', url.trim(), dest], { timeout: 15 * 60_000, env: GIT_ENV, maxBuffer: 10 * 1024 * 1024 });
  } catch (e: any) {
    const msg = String(e.stderr || e.message);
    if (/Permission denied \(publickey\)|Could not read from remote repository|Authentication failed|could not read Username|terminal prompts disabled|Repository not found/i.test(msg))
      throw new Error(
        'Depoya erişilemedi: bu makinenin depoya erişim izni yok. Aşağıdaki SSH anahtarını depoya ekle (GitHub: Settings → Deploy keys → Add, "Allow write access" işaretli) ve SSH adresini (git@…) kullan.',
      );
    if (/Host key verification failed/i.test(msg)) throw new Error('Sunucunun anahtarı daha önce görülenden farklı (known_hosts); güvenlik için klonlanmadı.');
    throw new Error(`git clone olmadı: ${msg.trim().split('\n').slice(-2).join(' ')}`);
  }
}
