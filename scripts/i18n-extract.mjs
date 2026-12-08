#!/usr/bin/env node
/**
 * Collect every interface message from the code into i18n/locales/<lang>.json.
 *   pnpm i18n:extract          add new keys (empty = not translated yet), drop keys no longer used
 *   pnpm i18n:check            fail when a key is untranslated, or a t()/tx() call has a non-literal message
 * A message is the first argument of t(…) or tx(…), a string literal (variables go in the second argument).
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIRS = ['web/src', 'server', 'menubar'];
const LANGS = ['en', 'de', 'es', 'ru'];
const check = process.argv.includes('--check');

const files = [];
const walk = (d) => {
  for (const n of readdirSync(d)) {
    const f = join(d, n);
    if (statSync(f).isDirectory()) walk(f);
    else if (/\.(ts|tsx|swift)$/.test(n) && !n.endsWith('.d.ts') && !/(^|\/)i18n\.tsx?$/.test(n)) files.push(f);
  }
};
DIRS.forEach((d) => walk(join(ROOT, d)));

const keys = new Map(); // key -> first place it is used
const problems = [];
// t('…') / tx("…") / t(`…`) with a literal first argument; anything else after t( is reported
const CALL = /(?<![\w.$])(?:t|tx)\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\$]|\\.|\$(?!\{))*)`)/g;
// A backtick message with `${…}` is also non-literal: CALL only matches templates without interpolation, and
// OTHER only catches calls that do not start with a quote/backtick.
const DYNAMIC_TEMPLATE = /(?<![\w.$])(?:t|tx)\(\s*`(?:[^`\\]|\\.)*\$\{/g;
const OTHER = /(?<![\w.$]|function )(?:t|tx)\(\s*(?![\s'"`)])/g;
const unescape = (body, q) => JSON.parse('"' + body.replace(/\\(['`])/g, '$1').replace(/(?<!\\)"/g, '\\"').replace(/\n/g, '\\n') + '"');
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  const line = (i) => text.slice(0, i).split('\n').length;
  if (f.endsWith('.swift')) {
    // the menu bar app: L("…") with a plain string (variables in a dictionary)
    for (const m of text.matchAll(/(?<![\w.])L\(\s*"((?:[^"\\\n]|\\.)*)"/g)) {
      const key = JSON.parse(`"${m[1]}"`);
      if (!keys.has(key)) keys.set(key, `${relative(ROOT, f)}:${line(m.index)}`);
    }
    continue;
  }
  for (const m of text.matchAll(CALL)) {
    const key = m[1] !== undefined ? unescape(m[1]) : m[2] !== undefined ? unescape(m[2]) : unescape(m[3]);
    if (!keys.has(key)) keys.set(key, `${relative(ROOT, f)}:${line(m.index)}`);
  }
  for (const m of text.matchAll(DYNAMIC_TEMPLATE)) problems.push(`${relative(ROOT, f)}:${line(m.index)}: message is not a string literal`);
  for (const m of text.matchAll(OTHER)) problems.push(`${relative(ROOT, f)}:${line(m.index)}: message is not a string literal`);
}

let missing = 0;
for (const l of LANGS) {
  const file = join(ROOT, 'i18n', 'locales', `${l}.json`);
  const old = JSON.parse(readFileSync(file, 'utf8'));
  const next = {};
  for (const k of [...keys.keys()].sort((a, b) => a.localeCompare(b, 'tr'))) next[k] = old[k] ?? '';
  const untranslated = Object.entries(next).filter(([, v]) => v === '' || (typeof v === 'object' && !v.other)).length;
  missing += untranslated;
  const dropped = Object.keys(old).filter((k) => !keys.has(k)).length;
  if (!check) writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
  console.log(`${l}: ${keys.size} messages, ${untranslated} untranslated${dropped ? `, ${dropped} no longer used${check ? '' : ' (removed)'}` : ''}`);
}
for (const p of problems) console.log(`  ! ${p}`);
if (check && (missing || problems.length)) process.exit(1);
