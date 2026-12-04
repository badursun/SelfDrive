import { Fragment, type ReactNode } from 'react';
import { LANGS, isLang, locale, normalizeLang, setLangSource, t, type Lang, type Vars } from '../../i18n/index.ts';

/**
 * The interface language of this browser: chosen in Settings (or on the first screen), else the browser's own
 * language, else English. Changing it reloads the page. Requests carry it (x-selfdrive-lang) so the daemon answers
 * in it too.
 */
const KEY = 'selfdrive.lang';
const fromBrowser = () => {
  for (const l of navigator.languages ?? [navigator.language]) {
    const n = normalizeLang(l);
    if (n !== 'en' || /^en\b/i.test(l)) return n;
  }
  return 'en' as Lang;
};
const saved = localStorage.getItem(KEY);
export const lang: Lang = isLang(saved) ? saved : fromBrowser();
setLangSource(() => lang);
document.documentElement.lang = lang;

/** Choose the interface language (this browser), tell the daemon (its own messages), reload. */
export async function setLang(l: Lang, opts: { agents?: boolean } = {}) {
  localStorage.setItem(KEY, l);
  const body: Record<string, string> = { uiLanguage: l };
  if (opts.agents) body.language = LANGS.find((x) => x.id === l)!.agent;
  await fetch('/api/global', { method: 'PUT', headers: { 'content-type': 'application/json', 'x-selfdrive': '1', 'x-selfdrive-lang': l }, body: JSON.stringify(body) }).catch(() => {});
  location.reload();
}
/** A browser that never chose: follow the language this SelfDrive was set to (once). */
export function adoptLang(l: string | null | undefined) {
  if (!localStorage.getItem(KEY) && isLang(l) && l !== lang) {
    localStorage.setItem(KEY, l);
    location.reload();
  }
}
export const langChosen = () => !!localStorage.getItem(KEY);

export { LANGS, locale, t, type Lang };

/**
 * A message with markup: tags in the text become elements, so translators can move them.
 *   tx('Terminalde <code>{cmd}</code> çalıştır', { cmd: 'selfdrive status' })
 *   tx('<b>Kaydet</b> ya da <link>yardım</link>', {}, { link: (s) => <a href="…">{s}</a> })
 * Built in: <b>, <i>, <code>, <kbd>, <br/>.
 */
type Render = (children: ReactNode) => ReactNode;
const BUILTIN: Record<string, Render> = {
  b: (c) => <b>{c}</b>,
  i: (c) => <i>{c}</i>,
  code: (c) => <code>{c}</code>,
  kbd: (c) => <kbd>{c}</kbd>,
};
export function tx(key: string, vars?: Vars, tags: Record<string, Render> = {}): ReactNode {
  const s = t(key, vars);
  const out: ReactNode[] = [];
  const re = /<br\s*\/>|<(\w+)>([\s\S]*?)<\/\1>/g;
  let last = 0;
  let k = 0;
  for (const m of s.matchAll(re)) {
    if (m.index! > last) out.push(s.slice(last, m.index));
    if (m[0].startsWith('<br')) out.push(<br key={k++} />);
    else {
      const r = tags[m[1]] ?? BUILTIN[m[1]];
      out.push(<Fragment key={k++}>{r ? r(m[2]) : m[2]}</Fragment>);
    }
    last = m.index! + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out.length === 1 ? out[0] : <>{out}</>;
}

// ---- dates and numbers in the interface language ----
export const fmtTime = (ts: number | Date, opts: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' }) =>
  new Date(ts).toLocaleTimeString(locale(), opts);
export const fmtDate = (ts: number | Date, opts?: Intl.DateTimeFormatOptions) => new Date(ts).toLocaleDateString(locale(), opts);
export const fmtDateTime = (ts: number | Date, opts?: Intl.DateTimeFormatOptions) => new Date(ts).toLocaleString(locale(), opts);
export const fmtNum = (n: number, opts?: Intl.NumberFormatOptions) => n.toLocaleString(locale(), opts);
