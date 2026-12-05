import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// The modules read DATA_DIR at import time, so this test owns its home.
const home = mkdtempSync(join(tmpdir(), 'sd-skill-frontmatter-'));
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

const { skillInfo } = await import('../../server/skills.ts');
const { previewUpload } = await import('../../server/skillImport.ts');

const folded = `---
name: demo
description: >-
  Read for deployment rules
license: MIT
use:
  developer: NEVER bypass tests
---

Body
`;
const inline = `---
name: plain
description: "Read for setup rules"
---

Body
`;

test('a folded skill description stops at the next top-level key', (t) => {
  t.after(() => rmSync(home, { recursive: true, force: true }));

  const dir = join(home, 'skills', 'demo');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), folded);
  const info = skillInfo({
    id: 'demo',
    title: 'Demo',
    summary: 'Demo',
    source: 'test',
    license: 'MIT',
    dirs: ['demo'],
    use: {},
    origin: 'user',
  });
  assert.equal(info.descriptions[0].description, 'Read for deployment rules', 'nested use rules must not enter the description');

  const inlineDir = join(home, 'skills', 'plain');
  mkdirSync(inlineDir, { recursive: true });
  writeFileSync(join(inlineDir, 'SKILL.md'), inline);
  const inlineInfo = skillInfo({
    id: 'plain',
    title: 'Plain',
    summary: 'Plain',
    source: 'test',
    license: 'MIT',
    dirs: ['plain'],
    use: {},
    origin: 'user',
  });
  assert.equal(inlineInfo.descriptions[0].description, 'Read for setup rules', 'inline description control');

  const preview = previewUpload([{ path: 'demo/SKILL.md', data: Buffer.from(folded).toString('base64') }]);
  assert.equal(preview.candidates[0].description, 'Read for deployment rules', 'import preview must use the same folded-block boundary');
});
