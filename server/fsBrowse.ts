import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, readSync, closeSync, readdirSync, statSync, type Dirent } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { t } from './i18n.ts';

/**
 * The folder explorer of the new-project dialog, on the machine on screen: entries with a few hints (git, stack),
 * a preview of the selected folder, and creating a folder. Reads names, sizes, dates and the first lines of a
 * README only.
 */

/** Files that say what a folder is; first match wins per label. */
const MARKERS: [string, string][] = [
  ['package.json', 'Node'],
  ['go.mod', 'Go'],
  ['Cargo.toml', 'Rust'],
  ['pyproject.toml', 'Python'],
  ['requirements.txt', 'Python'],
  ['composer.json', 'PHP'],
  ['Gemfile', 'Ruby'],
  ['pom.xml', 'Java'],
  ['build.gradle', 'Java'],
  ['build.gradle.kts', 'Kotlin'],
  ['Package.swift', 'Swift'],
  ['pubspec.yaml', 'Flutter'],
  ['deno.json', 'Deno'],
  ['global.asa', 'ASP'],
  ['default.asp', 'ASP'],
  ['compose.yml', 'Docker'],
  ['docker-compose.yml', 'Docker'],
  ['Dockerfile', 'Docker'],
];

const markersOf = (dir: string) => {
  const out: string[] = [];
  for (const [f, label] of MARKERS) if (!out.includes(label) && existsSync(join(dir, f))) out.push(label);
  return out;
};
const isGit = (dir: string) => existsSync(join(dir, '.git'));

export const expand = (p: string) => resolve(p.replace(/^~(?=$|\/)/, homedir()));

export interface Entry {
  name: string;
  dir: boolean;
  size: number;
  mtime: number;
  git?: boolean;
  markers?: string[];
  project?: string;
}

const MAX = 600;

function safeEntries(dir: string): Dirent[] {
  return readdirSync(dir, { withFileTypes: true });
}

/** Dirent knows real folders; a link is a folder only when its target is one. */
function isFolder(base: string, d: Dirent): boolean {
  if (d.isDirectory()) return true;
  if (!d.isSymbolicLink()) return false;
  try {
    return statSync(join(base, d.name)).isDirectory();
  } catch {
    return false;
  }
}

export function listDir(asked: string, opts: { hidden: boolean; projects: Map<string, string> }) {
  // a path that is not on this machine (e.g. typed for another one): show the nearest folder that exists
  let base = asked;
  let note: string | null = null;
  let entries: Entry[] = [];
  let truncated = false;
  try {
    while (dirname(base) !== base) {
      if (existsSync(base) && (base === asked || statSync(base, { throwIfNoEntry: false })?.isDirectory())) break;
      base = dirname(base);
    }
    if (base !== asked) note = t('{path} bu makinede yok; en yakın üst klasör gösteriliyor.', { path: asked });
    const all = safeEntries(base).filter((d) => opts.hidden || !d.name.startsWith('.'));
    all.sort((a, b) => {
      const ad = isFolder(base, a),
        bd = isFolder(base, b);
      return ad !== bd ? (ad ? -1 : 1) : a.name.localeCompare(b.name, 'tr', { numeric: true });
    });
    truncated = all.length > MAX;
    entries = all.slice(0, MAX).map((d) => {
      const full = join(base, d.name);
      let st: { size: number; mtimeMs: number; dir: boolean } = { size: 0, mtimeMs: 0, dir: d.isDirectory() };
      try {
        const s = statSync(full); // follows symlinks: a link to a folder is a folder
        st = { size: s.size, mtimeMs: s.mtimeMs, dir: s.isDirectory() };
      } catch {}
      const e: Entry = { name: d.name, dir: st.dir, size: st.dir ? 0 : st.size, mtime: Math.round(st.mtimeMs) };
      if (st.dir) {
        e.git = isGit(full);
        const m = markersOf(full);
        if (m.length) e.markers = m;
        const p = opts.projects.get(full);
        if (p) e.project = p;
      }
      return e;
    });
    entries.sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name, 'tr', { numeric: true })));
  } catch (e: any) {
    note = e.code === 'EACCES' ? t('{path} klasörünü okuma iznin yok.', { path: base }) : t('{path} okunamadı ({error}).', { path: base, error: e.code ?? e.message });
  }
  return { path: base, parent: dirname(base), entries, truncated, note };
}

function head(file: string, bytes = 4000) {
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const n = readSync(fd, buf, 0, bytes, 0);
    // write() returns complete characters and keeps an incomplete trailing sequence buffered; end() would emit U+FFFD.
    return new StringDecoder('utf8').write(buf.subarray(0, n));
  } finally {
    closeSync(fd);
  }
}

/** What is in a folder: counts, hints, git branch, agent instruction files, the start of its README. */
export function peek(path: string, projects: Map<string, string>) {
  const full = expand(path);
  const st = statSync(full);
  if (!st.isDirectory()) throw new Error(t('klasör değil'));
  const names = safeEntries(full);
  const visible = names.filter((d) => !d.name.startsWith('.'));
  let branch: string | null = null;
  if (isGit(full)) {
    try {
      const dotGit = join(full, '.git');
      // A linked worktree has a .git file; Git resolves its worktree-specific HEAD.
      const gitDir = statSync(dotGit).isDirectory()
        ? dotGit
        : resolve(full, String(execFileSync('git', ['-C', full, 'rev-parse', '--git-dir'], { encoding: 'utf8', timeout: 5000 })).trim());
      const h = readFileSync(join(gitDir, 'HEAD'), 'utf8').trim();
      branch = h.startsWith('ref: refs/heads/') ? h.slice(16) : h.slice(0, 10);
    } catch {
      branch = '?';
    }
  }
  const readme = names.find((d) => /^readme(\.(md|txt|markdown))?$/i.test(d.name) && d.isFile());
  let readmeText: string | null = null;
  if (readme) {
    try {
      readmeText = head(join(full, readme.name))
        .split('\n')
        .slice(0, 18)
        .join('\n')
        .slice(0, 1400);
    } catch {}
  }
  return {
    path: full,
    name: basename(full),
    folders: visible.filter((d) => isFolder(full, d)).length,
    files: visible.filter((d) => !isFolder(full, d)).length,
    empty: names.length === 0,
    git: branch !== null,
    branch,
    markers: markersOf(full),
    agentFiles: ['CLAUDE.md', 'AGENTS.md'].filter((f) => existsSync(join(full, f))),
    project: projects.get(full) ?? null,
    readme: readme ? { name: readme.name, text: readmeText } : null,
    mtime: Math.round(st.mtimeMs),
  };
}

export function makeDir(parent: string, name: string) {
  const n = String(name ?? '').trim();
  if (!n || n === '.' || n === '..' || /[/\\\0]/.test(n)) throw new Error(t('Geçersiz klasör adı'));
  const full = join(expand(parent), n);
  if (existsSync(full)) throw new Error(t('Bu adla bir şey zaten var'));
  mkdirSync(full);
  return { path: full };
}
