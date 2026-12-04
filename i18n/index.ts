/**
 * Interface languages, shared by the browser UI and the daemon (server messages the user reads).
 * The source language is Turkish: a message's Turkish text is its key, so `t('Kaydet')` is Turkish as written and
 * i18n/locales/<lang>.json holds the other languages. `pnpm i18n:extract` collects every key from the code.
 *  - variables: t('{n} görev engelli', { n }) — `{name}` is replaced;
 *  - plurals: a catalog entry may be { "one": "…", "other": "…" } (Russian also "few", "many"), chosen by `n`;
 *  - missing in a language: English, then the Turkish source;
 *  - one Turkish word, several meanings: a context prefix tells them apart, "tema::Açık" (light) vs "durum::Açık"
 *    (on). Turkish shows the part after "::".
 */
import de from './locales/de.json' with { type: 'json' };
import en from './locales/en.json' with { type: 'json' };
import es from './locales/es.json' with { type: 'json' };
import ru from './locales/ru.json' with { type: 'json' };

export const LANGS = [
  { id: 'en', name: 'English', agent: 'English', locale: 'en-US' },
  { id: 'tr', name: 'Türkçe', agent: 'Turkish', locale: 'tr-TR' },
  { id: 'de', name: 'Deutsch', agent: 'German', locale: 'de-DE' },
  { id: 'es', name: 'Español', agent: 'Spanish', locale: 'es-ES' },
  { id: 'ru', name: 'Русский', agent: 'Russian', locale: 'ru-RU' },
] as const;
export type Lang = (typeof LANGS)[number]['id'];
export type Vars = Record<string, string | number>;
type Entry = string | Partial<Record<Intl.LDMLPluralRule, string>>;

const CATALOGS: Record<Lang, Record<string, Entry>> = { tr: {}, en, de, ru, es } as Record<Lang, Record<string, Entry>>;

/** "de-AT", "Deutsch", "German", "ru" … → a supported language, else English. */
export function normalizeLang(x: unknown): Lang {
  const s = String(x ?? '').trim().toLowerCase();
  const hit = LANGS.find((l) => s === l.id || s.startsWith(`${l.id}-`) || s.startsWith(`${l.id}_`) || s === l.name.toLowerCase() || s === l.agent.toLowerCase());
  return hit?.id ?? 'en';
}
export const isLang = (x: unknown): x is Lang => LANGS.some((l) => l.id === x);
export const langInfo = (l: Lang) => LANGS.find((x) => x.id === l)!;

let source: () => Lang = () => 'en';
/** Who decides the language: the browser (its setting) or the daemon (the request's language). */
export function setLangSource(fn: () => Lang) {
  source = fn;
}
export const currentLang = () => source();
/** For Intl / toLocaleString. */
export const locale = (l: Lang = source()) => langInfo(l).locale;

function pick(e: Entry | undefined, lang: Lang, vars?: Vars): string | undefined {
  if (e === undefined || e === '') return undefined;
  if (typeof e === 'string') return e;
  const n = Number(vars?.n ?? vars?.count ?? 0);
  return e[new Intl.PluralRules(locale(lang)).select(n)] ?? e.other;
}
const fill = (s: string, vars?: Vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);

/** The message in a given language. */
export function translate(lang: Lang, key: string, vars?: Vars): string {
  const source = key.includes('::') ? key.slice(key.indexOf('::') + 2) : key;
  const s = lang === 'tr' ? source : (pick(CATALOGS[lang][key], lang, vars) ?? pick(CATALOGS.en[key], 'en', vars) ?? source);
  return fill(s, vars);
}
/** The message in the current language. */
export const t = (key: string, vars?: Vars) => translate(source(), key, vars);
