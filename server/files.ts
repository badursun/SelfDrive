import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve, sep } from 'node:path';
import { DATA_DIR } from './config.ts';
import { t } from './i18n.ts';
import { projectTmpDir } from './tmpfiles.ts';

/**
 * Files that travel between the user and the manager: screenshots and documents the user attaches (web chat,
 * Telegram) and files the manager shares back. They live outside the repository, one folder per project, so
 * nothing lands in git. A message carries them as an "[Attached files]" block of absolute paths: the agent
 * reads them from disk, and the chat shows them as previews (web/src/components/ManagerChat.tsx).
 */

export const FILES_ROOT = join(DATA_DIR, 'files');
export const MAX_FILE = 20 * 1024 * 1024; // Telegram bots can download up to 20 MB
export const BLOCK = '[Attached files]';

export interface StoredFile {
  id: string;
  name: string;
  path: string;
  size: number;
  mime: string;
}

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.log': 'text/plain',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.html': 'text/html',
  '.zip': 'application/zip',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
};
export const mimeOf = (name: string) => MIME[extname(name).toLowerCase()] ?? 'application/octet-stream';
/** Shown in the page itself; everything else downloads (an SVG or HTML file could run script on this origin). */
export const INLINE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'text/plain', 'video/mp4', 'video/webm', 'video/quicktime', 'audio/mpeg', 'audio/ogg', 'audio/mp4']);

const dirOf = (projectId: string) => join(FILES_ROOT, projectId.replace(/[^\w-]/g, '_'));
const safeName = (name: string) =>
  basename(String(name || 'file'))
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}._ -]/gu, '_')
    .replace(/^\.+/, '')
    // findFile refuses any stored name with "..": a name kept with one could be saved but never opened again
    .replace(/\.{2,}/g, '.')
    .slice(-120) || 'file';
const STORED = /^([a-z0-9]{6,20})__(.+)$/u;

export function saveFile(projectId: string, name: string, data: Buffer): StoredFile {
  if (!data.length) throw new Error(t('{name}: dosya boş', { name }));
  if (data.length > MAX_FILE) throw new Error(t('{name}: {mb} MB sınırını aşıyor', { name, mb: MAX_FILE / 1024 / 1024 }));
  const dir = dirOf(projectId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const id = Date.now().toString(36) + randomBytes(3).toString('hex');
  const clean = safeName(name);
  const path = join(dir, `${id}__${clean}`);
  writeFileSync(path, data, { mode: 0o600 });
  return { id, name: clean, path, size: data.length, mime: mimeOf(clean) };
}

/** A stored file by its file name (`<id>__<name>`), or null. */
export function findFile(projectId: string, stored: string): StoredFile | null {
  const m = stored.match(STORED);
  if (!m || stored.includes('/') || stored.includes('\\') || stored.includes('..')) return null;
  const path = join(dirOf(projectId), stored);
  if (!existsSync(path)) return null;
  return { id: m[1], name: m[2], path, size: statSync(path).size, mime: mimeOf(m[2]) };
}

const human = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** The block appended to a message: one absolute path per line, which the agent opens with its own tools. */
export function attachBlock(files: StoredFile[]): string {
  if (!files.length) return '';
  return `\n\n${BLOCK}\n${files.map((f) => `- ${f.path} (${f.mime}, ${human(f.size)})`).join('\n')}`;
}

/** Splits a message into its text and the stored files its block names (the chat shows them as previews). */
export function splitAttachments(text: string): { text: string; files: string[] } {
  const i = text.lastIndexOf(BLOCK);
  if (i < 0) return { text, files: [] };
  const files = text
    .slice(i + BLOCK.length)
    .split('\n')
    .map((l) => l.match(/^- (.+?)(?: \([^)]*\))?$/)?.[1])
    .filter((p): p is string => !!p)
    .map((p) => basename(p));
  return { text: text.slice(0, i).trimEnd(), files };
}

/** Names that should never leave the machine through share_file, whatever an agent asks. */
const SECRET = /(^|[/\\])(\.env(\..*)?|\.npmrc|\.netrc|\.pgpass|id_[a-z0-9]+|.*\.pem|.*\.key|.*\.p12|credentials(\.json)?|secrets?\.(json|ya?ml|toml)|hq\.env|auth\.json|telegram\.json)$/i;

/**
 * The manager shares a file with the user: it must be inside the project, the project's temporary folder or the
 * shared-file store, must not look like a secret, and is copied into the store so it stays after cleanups.
 */
export function shareFromDisk(projectId: string, projectPath: string, path: string): StoredFile {
  const abs = resolve(projectPath, path);
  if (!existsSync(abs)) throw new Error(`file not found: ${path}`);
  const real = realpathSync(abs);
  const roots = [projectPath, projectTmpDir(projectId), dirOf(projectId)].filter(existsSync).map((r) => realpathSync(r) + sep);
  if (!roots.some((r) => real.startsWith(r))) throw new Error('only files inside the project folder or its temporary folder can be shared');
  if (SECRET.test(real)) throw new Error('this file looks like a secret (keys, .env, credentials); it is not shared');
  const st = statSync(real);
  if (!st.isFile()) throw new Error('not a file');
  if (st.size > MAX_FILE) throw new Error(`file is larger than ${MAX_FILE / 1024 / 1024} MB`);
  // The store folder appears with the project's first upload; before that nothing in it can be the source.
  if (existsSync(dirOf(projectId)) && real.startsWith(realpathSync(dirOf(projectId)) + sep)) {
    const hit = findFile(projectId, basename(real));
    if (hit) return hit;
  }
  const dir = dirOf(projectId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const id = Date.now().toString(36) + randomBytes(3).toString('hex');
  const clean = safeName(basename(real));
  const dest = join(dir, `${id}__${clean}`);
  copyFileSync(real, dest);
  return { id, name: clean, path: dest, size: st.size, mime: mimeOf(clean) };
}
