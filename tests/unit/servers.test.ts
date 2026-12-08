import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeServer, resolveServer } from '../../server/servers.ts';
import type { ServerTarget } from '../../server/types.ts';

const S = (id: string, name: string, aliases: string[] = [], env: ServerTarget['env'] = 'production'): ServerTarget => ({
  id, name, aliases, env, host: `${id}.example`, user: 'root', port: 22, keyPath: '~/.ssh/k', path: '/opt/app', deploy: './deploy.sh', notes: '',
});
const list = [S('a', 'Ahmet', ['ahmetin sunucusu']), S('m', 'Mehmet Prod'), S('mt', 'Mehmet Test', [], 'test'), S('z', 'Zeynep')];
const pick = (q: string) => resolveServer(list, q);

test('resolves by name, alias, Turkish suffix and case', () => {
  assert.equal(pick('Ahmet').match?.id, 'a');
  assert.equal(pick("Ahmet'e yükle").match?.id, 'a');
  assert.equal(pick('AHMETİN SUNUCUSU').match?.id, 'a');
  assert.equal(pick('zeynep').match?.id, 'z');
  assert.equal(pick('a.example').match?.id, 'a', 'by host');
  assert.equal(pick('mehmet prod').match?.id, 'm');
  assert.equal(pick("Mehmet test'e at").match?.id, 'mt');
});

test('never guesses between two candidates or for an unknown name', () => {
  const r = pick('Mehmet');
  assert.equal(r.match, null);
  assert.deepEqual(r.candidates.map((s) => s.id).sort(), ['m', 'mt']);
  assert.equal(pick('Ali').match, null);
  assert.equal(pick('Ali').candidates.length, 0);
  assert.equal(pick('').match, null);
});

test('describes a server with how to connect and deploy', () => {
  const d = describeServer(list[0]);
  assert.match(d, /Ahmet \[PRODUCTION\]/);
  assert.match(d, /ssh -i "~\/\.ssh\/k" -p 22 root@a\.example/);
  assert.match(d, /deploy:\n {4}\.\/deploy\.sh/);
});
