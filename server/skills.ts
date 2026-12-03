import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, normalize, relative, sep } from 'node:path';
import { DATA_DIR, ROOT } from './config.ts';
import type { Role } from './types.ts';

/** The skill library bundled with SelfDrive (see skills/NOTICE.md for sources and licenses). */
export const SKILLS_DIR = join(ROOT, 'skills');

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

export function catalog(): SkillEntry[] {
  try {
    return JSON.parse(readFileSync(join(SKILLS_DIR, 'catalog.json'), 'utf8')).skills;
  } catch {
    return [];
  }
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
    description = block
      .split('\n')
      .filter((l) => /^\s+\S/.test(l))
      .map((l) => l.trim())
      .join(' ');
  }
  return { name, description: description.trim() };
}

function walk(dir: string, base: string, out: string[]) {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.') || name === '__pycache__') continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, base, out);
    else out.push(relative(base, full));
  }
}

export function skillInfo(entry: SkillEntry): SkillInfo {
  const files: string[] = [];
  const descriptions: SkillInfo['descriptions'] = [];
  for (const d of entry.dirs) {
    const dir = join(SKILLS_DIR, d);
    if (!existsSync(dir)) continue;
    walk(dir, SKILLS_DIR, files);
    const md = join(dir, 'SKILL.md');
    if (existsSync(md)) descriptions.push(frontmatter(readFileSync(md, 'utf8')));
  }
  // SKILL.md files first, then the rest
  files.sort((a, b) => Number(b.endsWith('SKILL.md')) - Number(a.endsWith('SKILL.md')) || a.localeCompare(b));
  return { ...entry, files, descriptions };
}

/** A file inside one of the skill's own folders; anything else is refused. */
function resolveSkillFile(entry: SkillEntry, rel: string): string {
  const full = normalize(join(SKILLS_DIR, rel));
  const inside = entry.dirs.some((d) => full.startsWith(join(SKILLS_DIR, d) + sep));
  if (!inside) throw new Error('file is not part of this skill');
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
    .flatMap((s) => s.dirs)
    .filter((d) => existsSync(join(SKILLS_DIR, d)));
  rmSync(root, { recursive: true, force: true });
  if (!dirs.length) return null;
  mkdirSync(join(root, '.claude-plugin'), { recursive: true });
  mkdirSync(skillsDir, { recursive: true });
  writeFileSync(
    join(root, '.claude-plugin', 'plugin.json'),
    JSON.stringify({ name: 'selfdrive-skills', version: '1.0.0', description: 'Skills enabled for this SelfDrive project.' }),
  );
  for (const d of dirs) symlinkSync(join(SKILLS_DIR, d), join(skillsDir, d), 'dir');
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
