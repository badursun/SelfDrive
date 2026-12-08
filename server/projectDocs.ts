import { closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, statSync, writeSync } from 'node:fs';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import { t } from './i18n.ts';

/**
 * Extra documents for a project's agents (a skill matrix, an addendum, an API contract…), kept IN the project so they
 * are versioned with it and every developer's agents see them, inside SelfDrive or not:
 *  - the files live in docs/agents/ (or anywhere in the repo, when an existing file is referenced),
 *  - docs/agents/index.json lists them with when to read each,
 *  - a marked block in CLAUDE.md / AGENTS.md lists them, so Claude, Codex and opencode all find them.
 * SelfDrive only ever rewrites its own marked block; the rest of those files is the user's.
 */
export const DOCS_DIR = 'docs/agents';
const MANIFEST = `${DOCS_DIR}/index.json`;
const START = '<!-- selfdrive:docs:start -->';
const END = '<!-- selfdrive:docs:end -->';
const TEXT_EXT = /^\.(md|markdown|txt|json|ya?ml|toml|csv|tsv|xml|html?|rst|adoc)$/i;

export interface ProjectDoc {
  /** Relative to the project root, with forward slashes. */
  path: string;
  title: string;
  /** When an agent should read it ("before touching payments"); empty = whenever relevant. */
  when: string;
  /** Read before starting any work. */
  mandatory: boolean;
}
export interface ProjectDocView extends ProjectDoc {
  exists: boolean;
  bytes: number;
  /** Copied into docs/agents by SelfDrive (removing it deletes the file) vs. an existing repo file it only references. */
  owned: boolean;
}

const posix = (p: string) => p.split(sep).join('/');

/** A path inside the project (symlinks resolved); anything that leaves it is refused. */
function inside(root: string, rel: string): string {
  if (!rel || rel.startsWith('/') || rel.includes('\\') || rel.split('/').includes('..')) throw new Error(t('geçersiz yol: {path}', { path: rel }));
  const full = join(root, rel);
  const realRoot = realpathSync(root);
  let probe = full;
  while (!existsSync(probe)) probe = dirname(probe);
  const real = realpathSync(probe);
  if (real !== realRoot && !real.startsWith(realRoot + sep)) throw new Error(t('proje dışında: {path}', { path: rel }));
  // A visible path can be a link to a hidden file inside the project; hidden files are repo code, not documents.
  if (hidden(posix(relative(realRoot, real)))) throw new Error(t('gizli klasöre/dosyaya yazılmaz: {path}', { path: rel }));
  return full;
}

/**
 * Every write SelfDrive makes into a project (an agent asks for it, maybe steered by the repo's own content): stays in
 * the project, never through a symlink (the repo could point docs/agents or CLAUDE.md anywhere), never into dot
 * folders (.git/config, .claude/settings.json are code, not documents).
 */
function writeIn(root: string, rel: string, data: string | Buffer) {
  if (rel.split('/').some((p) => p.startsWith('.'))) throw new Error(t('gizli klasöre/dosyaya yazılmaz: {path}', { path: rel }));
  inside(root, rel);
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  const full = inside(root, rel); // again, now that the folders exist
  const st = lstatSync(full, { throwIfNoEntry: false });
  if (st && !st.isFile()) throw new Error(t('düz dosya değil (bağlantı?): {path}', { path: rel }));
  const fd = openSync(full, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o644);
  try {
    writeSync(fd, typeof data === 'string' ? Buffer.from(data) : data);
  } finally {
    closeSync(fd);
  }
}
const present = (f: string) => !!lstatSync(f, { throwIfNoEntry: false });
const hidden = (rel: string) => rel.split('/').some((p) => p.startsWith('.'));

export function readManifest(root: string): ProjectDoc[] {
  try {
    const j = JSON.parse(readFileSync(join(root, MANIFEST), 'utf8'));
    return Array.isArray(j.docs) ? j.docs : [];
  } catch {
    return [];
  }
}

function writeManifest(root: string, docs: ProjectDoc[]) {
  writeIn(
    root,
    MANIFEST,
    JSON.stringify(
      {
        $comment: 'Documents for AI agents working in this repo. Managed by SelfDrive; listed in CLAUDE.md / AGENTS.md.',
        docs,
      },
      null,
      2,
    ) + '\n',
  );
}

export function listDocs(root: string): ProjectDocView[] {
  return readManifest(root).map((d) => {
    const full = join(root, d.path);
    const exists = existsSync(full);
    return { ...d, exists, bytes: exists ? statSync(full).size : 0, owned: d.path.startsWith(DOCS_DIR + '/') };
  });
}

function uniquePath(root: string, name: string): string {
  const ext = extname(name) || '.md';
  const stem =
    basename(name, extname(name))
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/ı/g, 'i')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase() || 'doc';
  let rel = `${DOCS_DIR}/${stem}${ext}`;
  for (let i = 2; present(join(root, rel)); i++) rel = `${DOCS_DIR}/${stem}-${i}${ext}`;
  return rel;
}

function titleOf(text: string, fallback: string) {
  return text.match(/^#\s+(.+)$/m)?.[1]?.trim().slice(0, 120) || fallback;
}

function add(root: string, d: ProjectDoc) {
  const docs = readManifest(root);
  if (docs.some((x) => x.path === d.path)) throw new Error(t('zaten listede: {path}', { path: d.path }));
  writeManifest(root, [...docs, d]);
  syncInstructionFiles(root);
}

/** Files picked on the user's computer: copied into docs/agents (never overwriting) and listed. */
export function uploadDocs(root: string, files: { name: string; data: string }[], opts: { when?: string; mandatory?: boolean } = {}) {
  if (!Array.isArray(files) || !files.length) throw new Error(t('Dosya seçilmedi'));
  if (files.length > 50) throw new Error(t('En fazla {n} dosya', { n: 50 }));
  const added: string[] = [];
  for (const f of files) {
    const name = basename(String(f.name));
    if (!TEXT_EXT.test(extname(name))) throw new Error(t('{name}: yalnızca metin belgeleri (md, txt, json, yaml, csv…)', { name }));
    const buf = Buffer.from(String(f.data), 'base64');
    if (buf.length > 2 * 1024 * 1024) throw new Error(t('{name}: {mb} MB sınırını aşıyor', { name, mb: 2 }));
    const rel = uniquePath(root, name);
    writeIn(root, rel, buf);
    add(root, { path: rel, title: titleOf(buf.toString('utf8'), basename(name, extname(name))), when: opts.when ?? '', mandatory: !!opts.mandatory });
    added.push(rel);
  }
  return added;
}

export function createDoc(root: string, name: string, content: string, opts: { when?: string; mandatory?: boolean } = {}) {
  // String(undefined) is "undefined", which would silently create a document with that name.
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed) throw new Error(t('Ad gerekli'));
  if (content.length > 2_000_000) throw new Error(t('Belge çok büyük'));
  if (!TEXT_EXT.test(extname(trimmed) || '.md')) throw new Error(t('{name}: yalnızca metin belgeleri (md, txt, json, yaml, csv…)', { name: trimmed }));
  const rel = uniquePath(root, trimmed);
  writeIn(root, rel, content.endsWith('\n') ? content : content + '\n');
  add(root, { path: rel, title: titleOf(content, String(name).trim()), when: opts.when ?? '', mandatory: !!opts.mandatory });
  return rel;
}

/** A file already in the repo (e.g. docs/architecture.md): referenced where it is, not copied. */
export function linkDoc(root: string, rel: string, opts: { when?: string; mandatory?: boolean } = {}) {
  rel = posix(String(rel).trim()).replace(/^\.\//, '');
  if (hidden(rel)) throw new Error(t('gizli klasöre/dosyaya yazılmaz: {path}', { path: rel }));
  const full = inside(root, rel);
  if (!existsSync(full) || !statSync(full).isFile()) throw new Error(t('dosya yok: {path}', { path: rel }));
  if (['CLAUDE.md', 'AGENTS.md'].includes(rel)) throw new Error(t('{path} zaten ajanlara yükleniyor', { path: rel }));
  add(root, { path: rel, title: titleOf(readFileSync(full, 'utf8').slice(0, 4000), basename(rel)), when: opts.when ?? '', mandatory: !!opts.mandatory });
  return rel;
}

export function updateDoc(root: string, path: string, patch: Partial<Pick<ProjectDoc, 'title' | 'when' | 'mandatory'>>) {
  const docs = readManifest(root);
  const d = docs.find((x) => x.path === path);
  if (!d) throw new Error(t('listede yok: {path}', { path }));
  if (patch.title !== undefined) d.title = String(patch.title).trim().slice(0, 120) || d.title;
  if (patch.when !== undefined) d.when = String(patch.when).trim().slice(0, 400);
  if (patch.mandatory !== undefined) d.mandatory = !!patch.mandatory;
  writeManifest(root, docs);
  syncInstructionFiles(root);
}

/** Drop from the list; a file SelfDrive copied into docs/agents is deleted too, a referenced repo file is left alone. */
export function removeDoc(root: string, path: string) {
  const docs = readManifest(root);
  if (!docs.some((x) => x.path === path)) throw new Error(t('listede yok: {path}', { path }));
  if (path.startsWith(DOCS_DIR + '/') && path !== MANIFEST) rmSync(inside(root, path), { force: true });
  writeManifest(
    root,
    docs.filter((x) => x.path !== path),
  );
  syncInstructionFiles(root);
}

export function readDoc(root: string, path: string): string {
  if (hidden(path)) throw new Error(t('gizli klasöre/dosyaya yazılmaz: {path}', { path }));
  if (!readManifest(root).some((x) => x.path === path)) throw new Error(t('listede yok: {path}', { path }));
  return readFileSync(inside(root, path), 'utf8');
}

export function writeDoc(root: string, path: string, content: string) {
  if (!readManifest(root).some((x) => x.path === path)) throw new Error(t('listede yok: {path}', { path }));
  if (content.length > 2_000_000) throw new Error(t('Belge çok büyük'));
  if (!TEXT_EXT.test(extname(path)) || ['CLAUDE.md', 'AGENTS.md'].includes(path)) throw new Error(t('yalnızca metin belgeleri yazılır: {path}', { path }));
  writeIn(root, path, content);
}

/** The block SelfDrive owns inside CLAUDE.md / AGENTS.md. */
function block(docs: ProjectDoc[]): string {
  const one = (v: string) => String(v).replace(/[\r\n`]+/g, ' ');
  const line = (d: ProjectDoc) =>
    `- \`${one(d.path)}\` — ${one(d.title)}${d.mandatory ? ' — **MUST read before starting any work**' : ''}${d.when ? `${d.mandatory ? '; ' : ' — '}read when: ${one(d.when)}` : ''}`;
  return [
    START,
    '<!-- Managed by SelfDrive (Docs panel). Edits inside this block are overwritten; write your own rules outside it. -->',
    '## Project documents for agents',
    'These documents are part of this project\'s rules. Read each one before the work it covers, and follow it.',
    'Subagents you start must be told about the ones relevant to their task.',
    '',
    ...docs.filter((d) => d.mandatory).map(line),
    ...docs.filter((d) => !d.mandatory).map(line),
    END,
  ].join('\n');
}

function putBlock(root: string, name: string, b: string | null) {
  const file = join(root, name);
  // a symlinked CLAUDE.md / AGENTS.md (it could point at ~/.zshrc) is left alone
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) return;
  const old = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const re = new RegExp(`\\n*${START}[\\s\\S]*?${END}\\n?`);
  let next: string;
  // A replacer function, not a string: a document title may contain "$&", "$`" or "$'", which a
  // replacement string would expand into the matched block or the surrounding file.
  if (re.test(old)) next = b ? old.replace(re, () => `\n\n${b}\n`) : old.replace(re, '\n');
  else if (b) next = `${old.replace(/\s*$/, '')}${old.trim() ? '\n\n' : ''}${b}\n`;
  else return;
  if (next !== old) writeIn(root, name, next);
}

/**
 * Make sure every supported CLI sees the documents:
 *  - Claude reads CLAUDE.md (and anything it imports with @file); Codex reads AGENTS.md (SelfDrive also lets it fall
 *    back to CLAUDE.md); opencode reads AGENTS.md, else CLAUDE.md.
 *  - The block goes into each of the two files that exists; if CLAUDE.md already imports @AGENTS.md, only into AGENTS.md.
 *  - Only AGENTS.md exists -> a one-line CLAUDE.md importing it is created, so Claude sees the same rules.
 *  - Neither exists -> AGENTS.md holds the block and CLAUDE.md imports it.
 */
export function syncInstructionFiles(root: string) {
  const docs = readManifest(root);
  const b = docs.length ? block(docs) : null;
  const claude = join(root, 'CLAUDE.md');
  const agents = join(root, 'AGENTS.md');
  const hasClaude = present(claude);
  const hasAgents = present(agents);
  const imports = hasClaude && existsSync(claude) && /^@AGENTS\.md\s*$/m.test(readFileSync(claude, 'utf8'));
  if (!b) {
    if (hasClaude) putBlock(root, 'CLAUDE.md', null);
    if (hasAgents) putBlock(root, 'AGENTS.md', null);
    return;
  }
  if (!hasClaude && !hasAgents) {
    putBlock(root, 'AGENTS.md', b);
    writeIn(root, 'CLAUDE.md', '@AGENTS.md\n');
    return;
  }
  if (hasAgents) putBlock(root, 'AGENTS.md', b);
  else if (imports) writeIn(root, 'AGENTS.md', `${b}\n`); // CLAUDE.md points at it, but the file is missing
  if (hasClaude && !imports) putBlock(root, 'CLAUDE.md', b);
  if (hasClaude && imports) putBlock(root, 'CLAUDE.md', null);
  if (!hasClaude) writeIn(root, 'CLAUDE.md', '@AGENTS.md\n');
}

/** For the role prompts: the documents every agent must read first, and the rest. */
export function docsPromptSection(root: string): string {
  const docs = readManifest(root);
  if (!docs.length) return '';
  const fmt = (d: ProjectDoc) => `- ${join(root, d.path)} — ${d.title}${d.when ? ` (read when: ${d.when})` : ''}`;
  const must = docs.filter((d) => d.mandatory);
  const rest = docs.filter((d) => !d.mandatory);
  return `
## Project documents (listed in ${DOCS_DIR}/index.json and in CLAUDE.md / AGENTS.md)
${must.length ? `MANDATORY — read these before you start any work, and again after a context compaction:\n${must.map(fmt).join('\n')}\n` : ''}${rest.length ? `Read these before the work they cover:\n${rest.map(fmt).join('\n')}\n` : ''}When you hand work to a subagent or your teammate, name the documents that apply to it.
`;
}
