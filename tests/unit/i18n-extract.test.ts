import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('i18n check accepts literal messages and rejects interpolated templates', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sd-i18n-extract-'));
  const script = join(root, 'scripts', 'i18n-extract.mjs');
  mkdirSync(join(root, 'scripts'), { recursive: true });
  mkdirSync(join(root, 'web', 'src'), { recursive: true });
  mkdirSync(join(root, 'server'), { recursive: true });
  mkdirSync(join(root, 'menubar'), { recursive: true });
  mkdirSync(join(root, 'i18n', 'locales'), { recursive: true });
  copyFileSync('scripts/i18n-extract.mjs', script);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const translations = { 'literal key': 'literal key' };
  for (const lang of ['en', 'de', 'es', 'ru']) writeFileSync(join(root, 'i18n', 'locales', `${lang}.json`), JSON.stringify(translations));
  const check = () => {
    try {
      return { status: 0, output: execFileSync(process.execPath, [script, '--check'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
    } catch (error: any) {
      return { status: error.status, output: `${error.stdout ?? ''}${error.stderr ?? ''}` };
    }
  };

  writeFileSync(join(root, 'web', 'src', 'literal.ts'), "t('literal key');\n");
  const control = check();
  assert.equal(control.status, 0, `control: a literal message must pass: ${control.output}`);

  writeFileSync(join(root, 'web', 'src', 'dynamic.ts'), 'const name = "x"; t(`dynamic ${name}`);\n');
  const target = check();
  assert.equal(target.status, 1, 'a template with an interpolation must fail i18n:check');
  assert.match(target.output, /message is not a string literal/, 'the non-literal call must be reported');
});
