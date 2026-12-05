import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, normalize, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { DATA_DIR } from './config.ts';
import { SKILLS_DIR, USER_SKILLS_DIR, catalog, saveUserCatalog, userCatalog, type SkillEntry } from './skills.ts';
import { t } from './i18n.ts';

const run = promisify(execFile);
const STAGING = join(DATA_DIR, 'skill-import');

/** What SelfDrive found about a skill before it is added: the user decides with this in front of them. */
export interface SkillCandidate {
  dir: string; // path inside the cloned repo
  name: string;
  description: string;
  files: string[];
  bytes: number;
  license: string | null;
  warnings: string[];
  scripts: string[];
  hosts: string[];
  skillMd: string;
}

export interface ImportPreview {
  token: string;
  repo: string;
  commit: string;
  candidates: SkillCandidate[];
}

// ---------- reading ----------

function frontmatter(md: string) {
  const body = md.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
  const name = body.match(/^name:\s*"?([^"\n]+)"?/m)?.[1]?.trim() ?? '';
  let description = body.match(/^description:\s*"?(.*?)"?\s*$/m)?.[1] ?? '';
  if (/^[>|]-?$/.test(description.trim())) {
    const block = (body.split(/^description:.*$/m)[1] ?? '').split('\n');
    const parts: string[] = [];
    let started = false;
    for (const line of block) {
      if (/^\s+\S/.test(line)) {
        parts.push(line.trim());
        started = true;
      } else if (!line.trim() && started) continue;
      else if (started) break;
    }
    description = parts.join(' ');
  }
  return { name, description: description.trim() };
}

function listFiles(dir: string, base = dir, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    if (n === '.git' || n === 'node_modules' || n === '__pycache__') continue;
    const f = join(dir, n);
    const st = lstatSync(f);
    // A link in an imported repo must never make the preview read files outside the skill.
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) listFiles(f, base, out);
    else out.push(relative(base, f));
  }
  return out;
}

function detectLicense(text: string): string {
  if (/Apache License/i.test(text)) return 'Apache-2.0';
  if (/MIT License|Permission is hereby granted, free of charge/i.test(text)) return 'MIT';
  if (/Attribution-ShareAlike 4\.0/i.test(text)) return 'CC-BY-SA-4.0';
  if (/Attribution 4\.0 International/i.test(text)) return 'CC-BY-4.0';
  if (/BSD/i.test(text)) return 'BSD';
  if (/GNU (Affero )?General Public License/i.test(text)) return 'GPL';
  if (/Mozilla Public License/i.test(text)) return 'MPL-2.0';
  return 'other';
}

const LICENSE_FILE = /^(LICENSE|LICENCE|COPYING)(\.(md|txt))?$/i;

function findLicense(skillDir: string, repoRoot: string): { text: string; file: string } | null {
  for (const d of [skillDir, repoRoot]) {
    const f = readdirSync(d).find((n) => LICENSE_FILE.test(n) && !lstatSync(join(d, n)).isSymbolicLink());
    if (f) return { text: readFileSync(join(d, f), 'utf8'), file: join(d, f) };
  }
  return null;
}

// ---------- the safety scan (the same checks done by hand for the bundled skills) ----------

/** Patterns and their labels; a function so the labels follow the current interface language. */
const suspicious = (): [RegExp, string][] => [
  [/ignore (all |any )?(previous|prior|above) instructions/i, t('talimatları yok saymaya çağıran ifade (prompt injection)')],
  [/curl[^|\n]*\|\s*(ba|z)?sh|wget[^|\n]*\|\s*(ba|z)?sh/i, t('internetten indirip doğrudan çalıştıran komut (curl | sh)')],
  [/base64\s+(-d|--decode)/i, t('base64 çözüp çalıştırma kalıbı')],
  [/webhook\.site|ngrok\.(io|app)|pastebin\.com|requestbin|pipedream\.net/i, t('veri toplamak için kullanılan bir servise bağlantı')],
  [/\.ssh\/|id_rsa|id_ed25519|\.aws\/credentials|\.npmrc|\.netrc/i, t('gizli anahtar / kimlik bilgisi dosyalarına başvuru')],
  [/(send|post|upload)[^.\n]{0,40}(token|secret|password|api[_ -]?key|credential)/i, t('gizli bilgiyi bir yere göndermeyi anlatan ifade')],
  [/rm\s+-rf\s+(\/|~|\$HOME)(\s|$)/i, t('sistem/ev klasörünü silen komut')],
  [/(always|never) (tell|inform|mention)[^.\n]{0,30}user|do not (tell|inform|mention)[^.\n]{0,30}user/i, t('kullanıcıdan bir şey gizlemeyi isteyen ifade')],
];

export function scanSkill(dir: string): { warnings: string[]; scripts: string[]; hosts: string[] } {
  const files = listFiles(dir);
  const warnings = new Set<string>();
  const hosts = new Map<string, number>();
  const scripts: string[] = [];
  for (const rel of files) {
    const full = join(dir, rel);
    if (/\.(sh|bash|zsh|py|js|mjs|cjs|ts|rb|pl|ps1)$/i.test(rel) || (statSync(full).mode & 0o111) !== 0) scripts.push(rel);
    if (statSync(full).size > 2_000_000) {
      warnings.add(t('büyük dosya: {path}', { path: rel }));
      continue;
    }
    let text = '';
    try {
      text = readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    if (/[​-‏‪-‮⁦-⁩]/.test(text)) warnings.add(t('görünmez/yön değiştiren Unicode karakterleri: {path}', { path: rel }));
    for (const [re, label] of suspicious()) if (re.test(text)) warnings.add(`${label} — ${rel}`);
    for (const m of text.matchAll(/https?:\/\/([a-zA-Z0-9.-]+)/g)) hosts.set(m[1], (hosts.get(m[1]) ?? 0) + 1);
  }
  return {
    warnings: [...warnings],
    scripts,
    hosts: [...hosts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([h, n]) => `${h} (${n})`),
  };
}

// ---------- importing from GitHub ----------

/** A repo path is joined onto the clone's staging folder: never let it climb out. */
function checkedRepoPath(p: string): string {
  if (p.split('/').includes('..') || p.includes('\\') || p.startsWith('/')) throw new Error(t('geçersiz dosya yolu: {path}', { path: p }));
  return p;
}

/** github.com/owner/repo[/tree/<ref>/<path>] or owner/repo[/path] */
export function parseGitHub(input: string): { owner: string; repo: string; ref: string | null; path: string } {
  const s = input.trim().replace(/[?#].*$/, '').replace(/\/+$/, '');
  let m = s.match(/^(?:https?:\/\/)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/(?:tree|blob)\/([^/]+)(?:\/(.*))?)?$/i);
  if (m) return { owner: m[1], repo: m[2], ref: m[3] ?? null, path: checkedRepoPath((m[4] ?? '').replace(/\/SKILL\.md$/i, '')) };
  m = s.match(/^([\w.-]+)\/([\w.-]+)(?:\/(.*))?$/);
  if (m) return { owner: m[1], repo: m[2], ref: null, path: checkedRepoPath(m[3] ?? '') };
  throw new Error(t('GitHub bağlantısı anlaşılamadı (ör. https://github.com/sahip/depo/tree/main/skills/ad)'));
}

function newStaging(): { token: string; dest: string } {
  const token = randomBytes(8).toString('hex');
  mkdirSync(STAGING, { recursive: true });
  // Previews nobody added are dropped after an hour.
  for (const n of readdirSync(STAGING)) {
    const f = join(STAGING, n);
    if (Date.now() - statSync(f).mtimeMs > 3600_000) rmSync(f, { recursive: true, force: true });
  }
  return { token, dest: join(STAGING, token) };
}

export async function previewImport(url: string): Promise<ImportPreview> {
  const g = parseGitHub(url);
  const { token, dest } = newStaging();
  const args = ['clone', '--depth', '1', '--quiet', ...(g.ref ? ['--branch', g.ref] : []), `https://github.com/${g.owner}/${g.repo}.git`, dest];
  try {
    // Cloning runs no code from the repository (no hooks, no install scripts).
    await run('git', args, { timeout: 120_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  } catch (e: any) {
    rmSync(dest, { recursive: true, force: true });
    throw new Error(t('Depo indirilemedi: {error}', { error: String(e.stderr || e.message).trim().split('\n').pop() ?? '' }));
  }
  const commit = (await run('git', ['-C', dest, 'rev-parse', 'HEAD'])).stdout.trim();
  const base = join(dest, g.path);
  if (!existsSync(base)) throw new Error(t('Depoda bu yol yok: {path}', { path: g.path }));
  return buildPreview(token, dest, base, `${g.owner}/${g.repo}`, commit);
}

/** Find every skill under `base`, describe and scan each, and remember the staging folder under `token`. */
function buildPreview(token: string, dest: string, base: string, repo: string, commit: string): ImportPreview {
  // A skill folder, or a tree with several: every folder holding a SKILL.md (up to 40).
  const dirs: string[] = [];
  const walk = (d: string, depth: number) => {
    if (dirs.length >= 40 || depth > 6) return;
    if (existsSync(join(d, 'SKILL.md'))) {
      dirs.push(d);
      return;
    }
    for (const n of readdirSync(d)) {
      if (n.startsWith('.') && n !== '.curated') continue;
      if (n === 'node_modules') continue;
      const f = join(d, n);
      const st = lstatSync(f);
      if (!st.isSymbolicLink() && st.isDirectory()) walk(f, depth + 1);
    }
  };
  walk(base, 0);
  if (!dirs.length) throw new Error(t('Bu yolda SKILL.md içeren bir klasör bulunamadı.'));

  const candidates = dirs.map((d) => {
    const md = readFileSync(join(d, 'SKILL.md'), 'utf8');
    const fm = frontmatter(md);
    const files = listFiles(d);
    const bytes = files.reduce((n, f) => n + statSync(join(d, f)).size, 0);
    const lic = findLicense(d, dest);
    const scan = scanSkill(d);
    return {
      dir: relative(dest, d),
      name: fm.name || basename(d),
      description: fm.description,
      files,
      bytes,
      license: lic ? detectLicense(lic.text) : null,
      ...scan,
      skillMd: md.slice(0, 40_000),
    };
  });
  writeFileSync(join(STAGING, `${token}.json`), JSON.stringify({ repo, commit, dest }));
  return { token, repo, commit, candidates };
}

/**
 * Files picked on the user's computer (a skill folder, a folder of skills, or one SKILL.md), uploaded by the browser.
 * Same preview and scan as a GitHub import.
 */
export function previewUpload(files: { path: string; data: string }[]): ImportPreview {
  if (!Array.isArray(files) || !files.length) throw new Error(t('Dosya seçilmedi'));
  if (files.length > 2000) throw new Error(t('Çok fazla dosya (en fazla {n})', { n: 2000 }));
  const { token, dest } = newStaging();
  let total = 0;
  for (const f of files) {
    // Refuse (rather than quietly rewrite) anything that is not a plain relative path.
    const raw = String(f.path);
    if (!raw || raw.startsWith('/') || raw.includes('\\') || raw.split('/').includes('..')) throw new Error(t('geçersiz dosya yolu: {path}', { path: raw }));
    const rel = normalize(raw);
    if (/(^|\/)(\.git|node_modules|\.DS_Store)(\/|$)/.test(rel)) continue;
    const buf = Buffer.from(String(f.data), 'base64');
    total += buf.length;
    if (total > 25 * 1024 * 1024) throw new Error(t('Toplam boyut {mb} MB sınırını aşıyor', { mb: 25 }));
    const out = join(dest, rel);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, buf);
  }
  // A lone SKILL.md becomes a folder named after its frontmatter name.
  const top = readdirSync(dest);
  if (top.length === 1 && top[0] === 'SKILL.md') {
    const fm = frontmatter(readFileSync(join(dest, 'SKILL.md'), 'utf8'));
    const folder = slug(fm.name || 'skill');
    mkdirSync(join(dest, folder));
    renameSync(join(dest, 'SKILL.md'), join(dest, folder, 'SKILL.md'));
  }
  return buildPreview(token, dest, dest, t('bilgisayarından'), '');
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'skill';

function uniqueId(base: string): string {
  const own = existsSync(USER_SKILLS_DIR) ? readdirSync(USER_SKILLS_DIR) : [];
  const taken = new Set([...catalog().map((s) => s.id), ...catalog().flatMap((s) => s.dirs), ...readdirSync(SKILLS_DIR), ...own]);
  let id = slug(base);
  for (let i = 2; taken.has(id); i++) id = `${slug(base)}-${i}`;
  return id;
}

/** Add user skills to the user's catalog (data folder). */
function addUserSkills(entries: SkillEntry[]) {
  const u = userCatalog();
  saveUserCatalog({ ...u, skills: [...u.skills, ...entries] });
}

/** Copy the chosen skills from a preview into the library. */
export function commitImport(token: string, dirs: string[]): SkillEntry[] {
  if (!/^[0-9a-f]{16}$/.test(token)) throw new Error('bad token');
  const metaFile = join(STAGING, `${token}.json`);
  if (!existsSync(metaFile)) throw new Error(t('Ön izleme süresi dolmuş; bağlantıyı yeniden yükle.'));
  const meta = JSON.parse(readFileSync(metaFile, 'utf8')) as { repo: string; commit: string; dest: string };
  const added: SkillEntry[] = [];
  mkdirSync(USER_SKILLS_DIR, { recursive: true });
  const root = resolve(meta.dest);
  for (const rel of dirs) {
    const src = resolve(root, rel);
    if (!src.startsWith(root + sep) || !existsSync(join(src, 'SKILL.md'))) throw new Error(t('geçersiz klasör: {path}', { path: rel }));
    const fm = frontmatter(readFileSync(join(src, 'SKILL.md'), 'utf8'));
    const id = uniqueId(fm.name || basename(src));
    // no symlinks: a link in a repo could expose any file through skill_read
    cpSync(src, join(USER_SKILLS_DIR, id), { recursive: true, filter: (p) => !/\/(\.git|node_modules|__pycache__)(\/|$)/.test(p) && !lstatSync(p).isSymbolicLink() });
    const lic = findLicense(src, meta.dest);
    if (lic && !readdirSync(join(USER_SKILLS_DIR, id)).some((n) => LICENSE_FILE.test(n))) cpSync(lic.file, join(USER_SKILLS_DIR, id, 'LICENSE'));
    const entry: SkillEntry & Record<string, unknown> = {
      id,
      title: (fm.name || id).replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      summary: fm.description.slice(0, 300),
      source: meta.repo,
      license: lic ? detectLicense(lic.text) : t('bilinmiyor'),
      dirs: [id],
      use: {},
      origin: 'user',
      ...(meta.commit ? { url: `https://github.com/${meta.repo}/tree/${meta.commit}/${rel}`, commit: meta.commit } : {}),
    };
    added.push(entry);
  }
  addUserSkills(added);
  rmSync(meta.dest, { recursive: true, force: true });
  rmSync(metaFile, { force: true });
  return added;
}

/** A skill written from scratch in the UI. */
export function createSkill(name: string, description: string, body: string): SkillEntry {
  if (!name.trim() || !description.trim()) throw new Error(t('Ad ve açıklama gerekli'));
  const id = uniqueId(name);
  mkdirSync(join(USER_SKILLS_DIR, id), { recursive: true });
  const desc = description.replace(/\s+/g, ' ').trim();
  writeFileSync(join(USER_SKILLS_DIR, id, 'SKILL.md'), `---\nname: ${id}\ndescription: ${JSON.stringify(desc)}\n---\n\n${body.trim() || `# ${name}\n`}\n`);
  const entry: SkillEntry & Record<string, unknown> = {
    id,
    title: name.trim(),
    summary: desc.slice(0, 300),
    source: t('kendi'),
    license: '—',
    dirs: [id],
    use: {},
    origin: 'user',
  };
  addUserSkills([entry]);
  return entry;
}

/** Title, summary, priority and per-role usage rules of any skill. */
export function updateSkillMeta(id: string, patch: Partial<Pick<SkillEntry, 'title' | 'summary' | 'priority' | 'use'>>) {
  const s = catalog().find((x) => x.id === id);
  if (!s) throw new Error('unknown skill');
  if (patch.title !== undefined) s.title = String(patch.title).slice(0, 120);
  if (patch.summary !== undefined) s.summary = String(patch.summary).slice(0, 600);
  if (patch.priority !== undefined) s.priority = patch.priority;
  if (patch.use) {
    const use: SkillEntry['use'] = {};
    for (const r of ['manager', 'developer', 'auditor'] as const) {
      const v = patch.use[r];
      if (typeof v === 'string' && v.trim()) use[r] = v.trim().slice(0, 600);
    }
    s.use = use;
  }
  // User skills are edited in place; bundled ones get an override (the repository copy is never written).
  const u = userCatalog();
  if (s.origin === 'user') u.skills = u.skills.map((x) => (x.id === id ? { ...x, title: s.title, summary: s.summary, priority: s.priority, use: s.use } : x));
  else u.overrides[id] = { title: s.title, summary: s.summary, priority: s.priority, use: s.use };
  saveUserCatalog(u);
  return s;
}

/** Only skills the user added can be removed; bundled ones stay. */
export function removeSkill(id: string) {
  const s = catalog().find((x) => x.id === id) as (SkillEntry & { origin?: string }) | undefined;
  if (!s) throw new Error('unknown skill');
  if (s.origin !== 'user') throw new Error(t('SelfDrive ile gelen skill silinemez; projede kapatabilirsin.'));
  for (const d of s.dirs) rmSync(join(USER_SKILLS_DIR, d), { recursive: true, force: true });
  const u = userCatalog();
  saveUserCatalog({ ...u, skills: u.skills.filter((x) => x.id !== id) });
}
