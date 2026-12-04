import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';
import { isLang, normalizeLang, setLangSource, type Lang } from '../i18n/index.ts';
import * as db from './db.ts';

/**
 * Messages the daemon writes for a person (errors, inbox lines, activity) use i18n/index.ts `t()`.
 * Inside a request: the language that browser sent (x-selfdrive-lang). Elsewhere (timers, broadcasts): the
 * interface language last chosen, stored in the global settings.
 */
const request = new AsyncLocalStorage<Lang>();
const global = (): Lang => {
  const v = db.globalSettings.get().uiLanguage;
  return isLang(v) ? v : 'en';
};
setLangSource(() => request.getStore() ?? global());

export function langMiddleware(req: Request, _res: Response, next: NextFunction) {
  const h = req.headers['x-selfdrive-lang'];
  if (!h) return next();
  request.run(normalizeLang(h), next);
}

export { t, locale, translate } from '../i18n/index.ts';
