import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import express from 'express';

// The local API reads the token and the data folder at import time, so this file owns its data folder.
const home = mkdtempSync(join(tmpdir(), 'sd-local-import-'));
process.env.SELFDRIVE_HOME = home;
process.env.SELFDRIVE_PORT = '4391';

const db = await import('../../server/db.ts');
const { localApi, writeLocalFiles } = await import('../../server/localApi.ts');

test('an import the route cannot read back is refused before anything is written', async () => {
  // the real router, mounted the way server/index.ts mounts it
  const app = express();
  app.use('/api/local', express.json(), localApi(() => { throw new Error('this route needs no runtime'); }, () => {}));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as { port: number }).port;
  writeLocalFiles(port);
  const token = readFileSync(join(home, 'local-token'), 'utf8');

  const folder = mkdtempSync(join(tmpdir(), 'sd-local-import-folder-'));
  const call = async (bundle: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}/api/local/projects/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-selfdrive-local': token },
      body: JSON.stringify({ bundle, path: folder }),
    });
    return res.status;
  };
  const bundle = (id: string, hold: string | null) => ({
    format: 'selfdrive-project',
    version: 1,
    project: { id, name: id, path: '/elsewhere', settings: JSON.stringify({}), hold, created_at: Date.now(), sort: 0, running: 0, planning: null, last_active_at: null },
    rows: { tasks: [], task_history: [], evidence: [], chat: [], messages: [], events: [], triggers: [], attention: [], task_comments: [] },
    kv: [],
  });

  try {
    // control: a well-formed bundle imports and its hand-over note reaches the manager
    assert.equal(await call(bundle('ok-1', null)), 200, 'control: a well-formed bundle imports');
    assert.ok(db.messages.pending('ok-1', 'manager').length > 0, 'control: the hand-over note is queued');

    // an unreadable `hold` used to be checked only after importProject() had committed, so the request answered
    // 400 while the project existed without its notes — and the client's retry said "already exists here".
    assert.notEqual(await call(bundle('bad-1', '{not json')), 200, 'an unreadable bundle must be refused');
    assert.equal(db.projects.get('bad-1'), null, 'a refused import must write nothing, so a retry can succeed');
  } finally {
    server.close();
  }
});
