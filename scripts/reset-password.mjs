// Forgot the password? Run on this Mac: `node scripts/reset-password.mjs`.
// It removes the password and signs everyone out; the next visit from 127.0.0.1 sets a new one.
import { existsSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
const dir = process.env.SELFDRIVE_HOME ?? join(homedir(), '.selfdrive');
const file = join(dir, 'auth.json');
if (existsSync(file)) unlinkSync(file);
try {
  new DatabaseSync(join(dir, 'selfdrive.db')).exec('DELETE FROM auth_sessions');
} catch {}
console.log('Password removed. Open http://127.0.0.1:1881/ on this Mac to set a new one.');
