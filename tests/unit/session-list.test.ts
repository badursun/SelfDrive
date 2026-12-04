import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claudeProjectDir } from '../../server/sessionList.ts';

test("Claude's project folder name: every non letter/digit becomes a dash (spaces too)", () => {
  assert.equal(claudeProjectDir('/Users/me/Developer/projects/My Game Studio'), '-Users-me-Developer-projects-My-Game-Studio');
  assert.equal(claudeProjectDir('/Users/me/my.app'), '-Users-me-my-app');
  assert.equal(claudeProjectDir('/Users/me/Çalışma_alanı'), '-Users-me--al--ma-alan-');
});

test('a Codex conversation started elsewhere counts for the folder its commands ran in', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { ranIn } = await import('../../server/sessionList.ts');
  const dir = mkdtempSync(join(tmpdir(), 'sd-rollout-'));
  const f = join(dir, 'rollout.jsonl');
  writeFileSync(f, '{"type":"session_meta","payload":{"cwd":"/Users/me/Documents/Codex/x"}}\n' + 'x'.repeat(9 * 1024 * 1024) + '\n{"cmd":["ls"],"cwd":"file:///Users/me/My%20Game%20Studio"}\n');
  assert.equal(ranIn(f, '/Users/me/My Game Studio'), true, 'URL form, past the first 8 MB chunk');
  assert.equal(ranIn(f, '/Users/me/My Game'), false, 'a folder whose name is only a prefix does not count');
  writeFileSync(f, '{"cwd":"/Users/me/My Game Studio/packages/api"}\n');
  assert.equal(ranIn(f, '/Users/me/My Game Studio'), true, 'a subfolder counts');
});
