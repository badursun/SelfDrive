import assert from 'node:assert/strict';
import { test } from 'node:test';
import { translate } from '../../i18n/index.ts';

const key = 'Konu yeniden açıldı';
const expected: Record<string, string> = {
  en: 'Thread reopened',
  de: 'Thread wieder geöffnet',
  es: 'Hilo reabierto',
  ru: 'Тема открыта снова',
};

test('the mailbox reopen message is translated in every supported language', () => {
  assert.equal(translate('en', 'Konu yeniden açıldı.'), 'Thread reopened.', 'control key must stay translated');
  for (const [lang, want] of Object.entries(expected)) assert.equal(translate(lang as any, key), want, `${lang} must translate ${key}`);
});
