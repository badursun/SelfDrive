import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claudeProjectDir } from '../../server/sessionList.ts';

test("Claude's project folder name: every non letter/digit becomes a dash (spaces too)", () => {
  assert.equal(claudeProjectDir('/Users/me/Developer/projects/My Game Studio'), '-Users-me-Developer-projects-My-Game-Studio');
  assert.equal(claudeProjectDir('/Users/me/my.app'), '-Users-me-my-app');
  assert.equal(claudeProjectDir('/Users/me/Çalışma_alanı'), '-Users-me--al--ma-alan-');
});
