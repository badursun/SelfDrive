import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.SELFDRIVE_HOME = mkdtempSync(join(tmpdir(), 'sd-guard-'));
const db = await import('../../server/db.ts');
const { BUILTIN_RULES, checkCommand, commandOf, guardRules, matchRule, resetGuard, RETRY_MS } = await import('../../server/guard.ts');

const who = { projectId: 'p1', project: 'P', role: 'developer' as const };
const id = (cmd: string) => matchRule(cmd, BUILTIN_RULES.map((r) => ({ ...r, action: 'warn' as const })))?.id ?? null;

test('built-in rules catch the destructive commands, also inside ssh and chains', () => {
  assert.equal(id('docker system prune -af'), 'docker-prune');
  assert.equal(id('docker image prune -f --filter dangling=true'), 'docker-prune');
  assert.equal(id("ssh -p 2222 root@host 'cd /opt && docker builder prune'"), 'docker-prune');
  assert.equal(id('docker compose -p app down -v'), 'compose-down-volumes');
  assert.equal(id('docker-compose down --volumes'), 'compose-down-volumes');
  assert.equal(id('psql -c "DROP TABLE users;"'), 'sql-drop');
  assert.equal(id('dropdb shop'), 'sql-drop');
  assert.equal(id("mysql -e 'truncate table orders;'"), 'sql-truncate');
  assert.equal(id('redis-cli FLUSHALL'), 'redis-flush');
  assert.equal(id('git push --force origin main'), 'git-force-push');
  assert.equal(id('git push -f'), 'git-force-push');
  assert.equal(id('git push origin +main'), 'git-force-push');
  assert.equal(id('rm -rf /var/lib/app'), 'rm-recursive');
  assert.equal(id('lsof -ti:3000 | xargs kill'), 'kill-force');
  assert.equal(id('sudo reboot'), 'power');
});

test('ordinary commands are not matched', () => {
  for (const c of ['docker ps', 'docker compose -p app down', 'docker compose up -d', 'git push origin main', 'truncate -s 0 log.txt',
    'echo "drop table" > notes.md && cat notes.md', 'git status', 'pnpm test', 'grep -r reboot docs/'])
    assert.equal(id(c), c === 'echo "drop table" > notes.md && cat notes.md' ? 'sql-drop' : null, c);
});

test('defaults: the catastrophic ones warn, the rest are allowed', () => {
  const rules = guardRules();
  const action = (rid: string) => rules.find((r) => r.id === rid)!.action;
  for (const rid of ['docker-prune', 'compose-down-volumes', 'sql-drop', 'sql-truncate', 'git-force-push']) assert.equal(action(rid), 'warn', rid);
  for (const rid of ['rm-recursive', 'git-reset-hard', 'kill-force', 'power']) assert.equal(action(rid), 'allow', rid);
});

test('warn stops the first attempt and lets the same command through the second time', () => {
  resetGuard();
  const t0 = 1_000_000;
  const first = checkCommand(who, 'docker system prune -af', t0);
  assert.equal(first.decision, 'deny');
  assert.match(first.reason!, /\[SelfDrive guard\].*run exactly the same command again/s);
  // another agent or another command does not consume the warning
  assert.equal(checkCommand({ ...who, role: 'manager' }, 'docker system prune -af', t0 + 1).decision, 'deny');
  assert.equal(checkCommand(who, 'docker volume prune', t0 + 2).decision, 'deny');
  const second = checkCommand(who, 'docker   system prune -af', t0 + 1000);
  assert.equal(second.decision, 'allow', 'same command (whitespace aside) passes');
  assert.equal(second.hit?.outcome, 'passed');
  // the pass is used up: a third run is a fresh first attempt
  assert.equal(checkCommand(who, 'docker system prune -af', t0 + 2000).decision, 'deny');
  // a retry after the window is a fresh first attempt too
  resetGuard();
  checkCommand(who, 'git push --force', t0);
  assert.equal(checkCommand(who, 'git push --force', t0 + RETRY_MS + 1).decision, 'deny');
});

test('block always refuses; allow never interferes; the user can add own rules', () => {
  resetGuard();
  const g = db.globalSettings.get();
  db.globalSettings.set({ ...g, guard: { rules: { 'sql-drop': 'block', 'docker-prune': 'allow' }, custom: [{ id: 'c1', label: 'prod db', pattern: String.raw`psql\b.*prod-db`, action: 'warn' }] } });
  for (let i = 0; i < 3; i++) assert.equal(checkCommand(who, 'psql -c "drop database x"', 10 + i).decision, 'deny');
  assert.match(checkCommand(who, 'dropdb x', 20).reason!, /Blocked by the user's guard rule/);
  assert.equal(checkCommand(who, 'docker system prune -af', 30).decision, 'allow');
  assert.equal(checkCommand(who, 'psql -h prod-db -c "select 1"', 40).decision, 'deny');
  assert.equal(checkCommand(who, 'psql -h prod-db -c "select 1"', 41).decision, 'allow');
  db.globalSettings.set(g);
});

test('commandOf reads Claude and Codex shell tool inputs only', () => {
  assert.equal(commandOf({ command: 'ls' }), 'ls');
  assert.equal(commandOf({ command: ['bash', '-lc', 'ls'] }), 'bash -lc ls');
  assert.equal(commandOf({ file_path: '/x' }), null);
  assert.equal(commandOf(null), null);
});
