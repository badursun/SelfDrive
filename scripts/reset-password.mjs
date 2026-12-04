// Forgot the password? On the machine SelfDrive runs on: `selfdrive reset-password`
// (from a checkout: `node scripts/reset-password.mjs`). It removes the password, signs everyone out and prints a
// one-time setup link for a new one.
import { randomBytes } from 'node:crypto';
import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
const dir = process.env.SELFDRIVE_HOME ?? join(homedir(), '.selfdrive');
const port = process.argv[2] ?? process.env.SELFDRIVE_PORT ?? '1881';
const file = join(dir, 'auth.json');
if (existsSync(file)) unlinkSync(file);
try {
  new DatabaseSync(join(dir, 'selfdrive.db')).exec('DELETE FROM auth_sessions');
} catch {}
const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const v = Array.from(randomBytes(8), (b) => A[b % A.length]).join('');
const code = `${v.slice(0, 4)}-${v.slice(4)}`;
writeFileSync(join(dir, 'setup-code'), code + '\n', { mode: 0o600 });
const tr = /^tr/i.test(process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || '');
console.log(
  `${tr ? 'Parola silindi. Yenisini belirlemek için bu makinede aç:' : 'Password removed. To set a new one, open on this machine:'} http://127.0.0.1:${port}/#setup=${code}`,
);
