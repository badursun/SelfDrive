#!/usr/bin/env node
/**
 * Publish the newest release/ bundle as a GitHub release (needs gh, signed in, with push rights):
 *   pnpm release            # build the bundles first (committed code only)
 *   pnpm release:publish    # tag v<version> on that commit and upload the files
 * The installer's default source is releases/latest/download, so the newest published release is what
 * `curl -fsSL https://github.com/badursun/SelfDrive/releases/latest/download/install.sh | sh` installs.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const base = join(ROOT, 'release');
const versionOf = (dir) => {
  try {
    return String(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')).version ?? '');
  } catch {
    return '';
  }
};
// The newest version wins even if an older release directory was touched later; mtime only breaks version ties.
const dirs = readdirSync(base)
  .filter((d) => !d.startsWith('.building-'))
  .map((d) => join(base, d))
  .filter((d) => statSync(d).isDirectory())
  .sort((a, b) => versionOf(b).localeCompare(versionOf(a), undefined, { numeric: true }) || statSync(b).mtimeMs - statSync(a).mtimeMs);
if (!dirs.length) throw new Error('no release/ bundle: run pnpm release first');
const dir = dirs[0];
const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
const tag = `v${m.version}`;
const files = ['install.sh', 'manifest.json', 'manifest.env', 'SHA256SUMS', ...Object.values(m.bundles).map((b) => b.file)].map((f) => join(dir, f));
// the release notes: this version's section of CHANGELOG.md
const log = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8');
const sec = log.split(/^## /m).find((s) => s.split(/\r?\n/, 1)[0].trim() === m.version);
const notes = join(tmpdir(), `selfdrive-notes-${m.version}.md`);
writeFileSync(notes, sec ? sec.slice(sec.indexOf('\n') + 1).trim() + '\n' : `SelfDrive ${m.version}\n`);
const full = execFileSync('git', ['-C', ROOT, 'rev-parse', m.commit], { encoding: 'utf8' }).trim();
console.log(`${tag} on ${m.commit}: ${files.length} files from ${dir}`);
execFileSync('gh', ['release', 'create', tag, ...files, '--target', full, '--title', `SelfDrive ${m.version}`, '--notes-file', notes], { cwd: ROOT, stdio: 'inherit' });
