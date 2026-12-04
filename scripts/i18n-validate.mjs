#!/usr/bin/env node
/**
 * Check translations against their Turkish keys: same {placeholders}, same <tags>, nothing empty, plural entries with
 * the forms the language needs. `node scripts/i18n-validate.mjs [lang…]`; exit 1 on any problem.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const langs = process.argv.slice(2).length ? process.argv.slice(2) : ['en', 'de', 'es', 'ru'];
const FORMS = { en: ['one', 'other'], de: ['one', 'other'], es: ['one', 'other'], ru: ['one', 'few', 'many', 'other'] };
const strip = (k) => (k.includes('::') ? k.slice(k.indexOf('::') + 2) : k);
const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
const tags = (s) => [...s.matchAll(/<\/?(\w+)\s*\/?>/g)].map((m) => m[0].replace(/\s/g, '')).sort().join('');

let bad = 0;
for (const l of langs) {
  const cat = JSON.parse(readFileSync(join(ROOT, 'i18n', 'locales', `${l}.json`), 'utf8'));
  const problems = [];
  for (const [key, val] of Object.entries(cat)) {
    const values = typeof val === 'string' ? [val] : Object.values(val ?? {});
    if (!values.length || values.some((v) => typeof v !== 'string' || !v.trim())) {
      problems.push(`empty: ${key}`);
      continue;
    }
    if (typeof val === 'object') {
      const miss = FORMS[l].filter((f) => !(f in val));
      if (miss.length) problems.push(`plural forms missing (${miss.join(',')}): ${key}`);
    }
    for (const v of values) {
      if (vars(v) !== vars(strip(key))) problems.push(`placeholders differ {${vars(key)}} vs {${vars(v)}}: ${key}`);
      if (tags(v) !== tags(strip(key))) problems.push(`tags differ: ${key}`);
    }
  }
  bad += problems.length;
  console.log(`${l}: ${Object.keys(cat).length} messages, ${problems.length} problems`);
  for (const p of problems.slice(0, 40)) console.log(`  ${p}`);
  if (problems.length > 40) console.log(`  … ${problems.length - 40} more`);
}
process.exit(bad ? 1 : 0);
