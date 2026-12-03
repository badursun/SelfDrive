import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.SELFDRIVE_HOME ?? join(homedir(), '.selfdrive');
export const HOST = '127.0.0.1';
export const PORT = Number(process.env.SELFDRIVE_PORT ?? 1881);
export const WEB_DEV_PORT = 5317;
export const BASE_URL = `http://${HOST}:${PORT}`;
export const IS_PROD = process.env.NODE_ENV === 'production';

mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });



export const HOOK_DIR = join(ROOT, 'server', 'hooks');
export const ADAPTERS_FILE = join(DATA_DIR, 'adapters.json');

/** Agent kit shipped with SelfDrive: the skill every agent loads, packaged as a Claude plugin. */
export const CLAUDE_PLUGIN_DIR = join(ROOT, 'agent-kit', 'claude-plugin');
export const SKILL_PATH = join(CLAUDE_PLUGIN_DIR, 'skills', 'selfdrive', 'SKILL.md');
export const readSkill = () => readFileSync(SKILL_PATH, 'utf8');
