import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, normalize, relative, sep } from 'node:path';
import { DATA_DIR, ROOT } from './config.ts';
import type { Role } from './types.ts';

/** The skill library bundled with SelfDrive (see skills/NOTICE.md for sources and licenses). Read-only at run time. */
export const SKILLS_DIR = join(ROOT, 'skills');
/**
 * The user's own skills (added in the UI) and their edits to bundled ones (usage rules, priority, title) live in the
 * data folder, never in the repository: they are personal and often project-specific.
 */
export const USER_SKILLS_DIR = join(DATA_DIR, 'skills');
const USER_CATALOG = join(USER_SKILLS_DIR, 'catalog.json');

export interface SkillEntry {
  id: string;
  title: string;
  summary: string;
  source: string;
  license: string;
  dirs: string[];
  default?: boolean;
  priority?: 'kritik' | 'yüksek' | 'normal';
  origin?: 'user';
  url?: string;
  /** Per-role usage rule that goes into that agent's prompt. */
  use: Partial<Record<Role, string>>;
}

export interface SkillInfo extends SkillEntry {
  /** name -> description, from each SKILL.md frontmatter. */
  descriptions: { name: string; description: string }[];
  files: string[];
}

type Overrides = Record<string, Partial<Pick<SkillEntry, 'title' | 'summary' | 'priority' | 'use'>>>;
export interface UserCatalog {
  skills: SkillEntry[];
  /** Edits to bundled skills, by id. */
  overrides: Overrides;
}

export function bundledCatalog(): SkillEntry[] {
  try {
    return (JSON.parse(readFileSync(join(SKILLS_DIR, 'catalog.json'), 'utf8')).skills as SkillEntry[]).filter((s) => s.origin !== 'user');
  } catch {
    return [];
  }
}

export function userCatalog(): UserCatalog {
  try {
    const j = JSON.parse(readFileSync(USER_CATALOG, 'utf8'));
    return { skills: Array.isArray(j.skills) ? j.skills : [], overrides: j.overrides ?? {} };
  } catch {
    return { skills: [], overrides: {} };
  }
}

export function saveUserCatalog(c: UserCatalog) {
  mkdirSync(USER_SKILLS_DIR, { recursive: true });
  writeFileSync(USER_CATALOG, JSON.stringify(c, null, 2) + '\n');
}

/** Bundled skills (with the user's edits applied) followed by the user's own. */
export function catalog(): SkillEntry[] {
  const u = userCatalog();
  return [...bundledCatalog().map((s) => ({ ...s, ...(u.overrides[s.id] ?? {}) })), ...u.skills.map((s) => ({ ...s, origin: 'user' as const }))];
}

/** Folder that holds a skill's directories. */
export const baseOf = (entry: SkillEntry) => (entry.origin === 'user' ? USER_SKILLS_DIR : SKILLS_DIR);

/**
 * Earlier versions wrote user skills into the repository's skills/ folder. Move them (folders and catalog entries)
 * to the data folder once, so they never end up in git.
 */
export function migrateUserSkills() {
  const file = join(SKILLS_DIR, 'catalog.json');
  let doc: any;
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return 0;
  }
  const mine = (doc.skills as SkillEntry[]).filter((s) => s.origin === 'user');
  if (!mine.length) return 0;
  const u = userCatalog();
  mkdirSync(USER_SKILLS_DIR, { recursive: true });
  // A hand-edited catalog cannot use migration to copy or delete outside the skill folders.
  const safeDir = (d: unknown): d is string => {
    if (typeof d !== 'string' || !d.trim()) return false;
    const p = normalize(d);
    return !isAbsolute(p) && p !== '..' && !p.startsWith(`..${sep}`) && !p.includes('\\');
  };
  for (const s of mine) {
    const dirs = (Array.isArray(s.dirs) ? s.dirs : []).filter(safeDir);
    for (const d of dirs) {
      const from = join(SKILLS_DIR, d);
      const to = join(USER_SKILLS_DIR, d);
      if (existsSync(from) && !existsSync(to)) cpSync(from, to, { recursive: true });
      rmSync(from, { recursive: true, force: true });
    }
    if (!u.skills.some((x) => x.id === s.id)) u.skills.push({ ...s, dirs });
  }
  saveUserCatalog(u);
  doc.skills = (doc.skills as SkillEntry[]).filter((s) => s.origin !== 'user');
  writeFileSync(file, JSON.stringify(doc, null, 2) + '\n');
  return mine.length;
}

export const defaultSkills = () => catalog().filter((s) => s.default).map((s) => s.id);

function frontmatter(md: string): { name: string; description: string } {
  const m = md.match(/^---\n([\s\S]*?)\n---/);
  const body = m?.[1] ?? '';
  const name = body.match(/^name:\s*"?([^"\n]+)"?/m)?.[1]?.trim() ?? '';
  // description may be inline, quoted, or a folded block (>-)
  let description = body.match(/^description:\s*"?(.*?)"?\s*$/m)?.[1] ?? '';
  if (/^[>|]-?$/.test(description.trim())) {
    const block = body.split(/^description:.*$/m)[1] ?? '';
    const parts: string[] = [];
    let started = false;
    for (const line of block.split('\n')) {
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

function walk(dir: string, base: string, out: string[]) {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.') || name === '__pycache__') continue;
    const full = join(dir, name);
    const st = lstatSync(full);
    // A skill folder is user data: a link must never be followed — out of the folder it would list files the
    // skill does not own, and around a cycle (link -> .) it makes statSync fail with ELOOP, which throws out of
    // skillInfo() and so out of the Skills panel and every agent start. Same rule as skillImport.listFiles().
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) walk(full, base, out);
    else out.push(relative(base, full));
  }
}

export function skillInfo(entry: SkillEntry): SkillInfo {
  const files: string[] = [];
  const descriptions: SkillInfo['descriptions'] = [];
  const base = baseOf(entry);
  for (const d of entry.dirs) {
    const dir = join(base, d);
    if (!existsSync(dir)) continue;
    walk(dir, base, files);
    const md = join(dir, 'SKILL.md');
    if (existsSync(md)) descriptions.push(frontmatter(readFileSync(md, 'utf8')));
  }
  // SKILL.md files first, then the rest
  files.sort((a, b) => Number(b.endsWith('SKILL.md')) - Number(a.endsWith('SKILL.md')) || a.localeCompare(b));
  return { ...entry, files, descriptions };
}

/** A file inside one of the skill's own folders; anything else is refused. */
function resolveSkillFile(entry: SkillEntry, rel: string): string {
  const base = baseOf(entry);
  const full = normalize(join(base, rel));
  const inside = entry.dirs.some((d) => full.startsWith(join(base, d) + sep));
  if (!inside) throw new Error('file is not part of this skill');
  // symlinks are resolved: a link in an imported skill must not reach ~/.ssh or the SelfDrive data folder
  if (existsSync(full)) {
    const real = realpathSync(full);
    if (!entry.dirs.some((d) => existsSync(join(base, d)) && real.startsWith(realpathSync(join(base, d)) + sep))) throw new Error('file is not part of this skill');
  }
  return full;
}

const TEXT = /\.(md|txt|json|ya?ml|toml|py|sh|js|mjs|ts|ql|qll|sarif|csv)$|LICENSE/i;

export function readSkillFile(id: string, rel: string): string {
  const entry = catalog().find((s) => s.id === id);
  if (!entry) throw new Error(`unknown skill ${id}`);
  const full = resolveSkillFile(entry, rel);
  if (!TEXT.test(full)) throw new Error('not a text file');
  return readFileSync(full, 'utf8');
}

export function writeSkillFile(id: string, rel: string, content: string) {
  const entry = catalog().find((s) => s.id === id);
  if (!entry) throw new Error(`unknown skill ${id}`);
  const full = resolveSkillFile(entry, rel);
  if (!existsSync(full) || !TEXT.test(full)) throw new Error('only existing text files can be edited');
  if (content.length > 2_000_000) throw new Error('file too large');
  writeFileSync(full, content);
}

/**
 * A Claude plugin per project holding exactly the enabled skills (as symlinks), so Claude and its subagents
 * see them as native skills ("selfdrive-skills:<name>"). Returns null when no skill is enabled.
 */
export function projectPluginDir(projectId: string, enabled: string[]): string | null {
  const root = join(DATA_DIR, 'plugins', projectId);
  const skillsDir = join(root, 'skills');
  const dirs = catalog()
    .filter((s) => enabled.includes(s.id))
    .flatMap((s) => s.dirs.map((d) => ({ d, full: join(baseOf(s), d) })))
    .filter((x) => existsSync(x.full));
  rmSync(root, { recursive: true, force: true });
  if (!dirs.length) return null;
  mkdirSync(join(root, '.claude-plugin'), { recursive: true });
  mkdirSync(skillsDir, { recursive: true });
  writeFileSync(
    join(root, '.claude-plugin', 'plugin.json'),
    JSON.stringify({ name: 'selfdrive-skills', version: '1.0.0', description: 'Skills enabled for this SelfDrive project.' }),
  );
  for (const { d, full } of dirs) symlinkSync(full, join(skillsDir, d), 'dir');
  return root;
}

/** The "Project skills" section of a role's system prompt: what is enabled, and when this role must use it. */
export function skillsPromptSection(role: Role, enabled: string[], adapter: string): string {
  const on = catalog().filter((s) => enabled.includes(s.id));
  if (!on.length) return '';
  const how =
    adapter === 'claude'
      ? 'Load a skill with your Skill tool (they are installed as "selfdrive-skills:<name>"), or read it with skill_read.'
      : 'Read a skill with the selfdrive skill_read tool (skill_read(id) for its SKILL.md, then any referenced file).';
  const lines = on.map((s) => {
    const info = skillInfo(s).descriptions;
    const names = info.map((d) => d.name).filter(Boolean);
    const desc = (info[0]?.description ?? s.title).replace(/\s+/g, ' ');
    const rule = s.use[role];
    return `- ${s.id}${names.length > 1 ? ` (skills: ${names.join(', ')})` : ''}: ${desc.length > 260 ? desc.slice(0, 260) + '…' : desc}${rule ? `\n  -> ${rule}` : ''}`;
  });
  return `
## Project skills (enabled by the user for this project)
${how} Subagents you spawn can use them too (tell them which one to load).
Having a skill is not enough: when a rule below says MANDATORY, apply that skill and say in your report or verdict that you did.
${lines.join('\n')}
`;
}
