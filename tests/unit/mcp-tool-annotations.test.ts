import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

process.env.SELFDRIVE_HOME = mkdtempSync(join(tmpdir(), 'sd-mcp-annotations-'));
const db = await import('../../server/db.ts');
const { buildMcpServer, TOOLS } = await import('../../server/mcp.ts');

type Kind = 'read' | 'add' | 'set' | 'replace' | 'remove' | 'interrupt' | 'mail-send' | 'mail-close';
const HINTS: Record<Kind, [boolean, boolean, boolean, boolean]> = {
  // readOnly, destructive, idempotent, openWorld
  read: [true, false, true, false],
  add: [false, false, false, false],
  set: [false, false, true, false],
  replace: [false, true, true, false],
  remove: [false, true, true, false],
  interrupt: [false, true, false, false],
  'mail-send': [false, false, false, true],
  'mail-close': [false, false, true, true],
};
// Every tool by name, with what its handler really does. A new tool must be added here.
const EXPECTED: Record<string, Kind> = {
  selfdrive_guide: 'read',
  project_status: 'read',
  kanban_list: 'read',
  kanban_get: 'read',
  kanban_create: 'add',
  kanban_update: 'replace',
  kanban_comment: 'add',
  kanban_delete: 'remove',
  send_message: 'add',
  btw: 'add',
  answer_developer: 'add',
  ask_manager: 'add',
  messages: 'read',
  project_pause: 'set',
  shared_mail_send: 'mail-send',
  shared_mail_close: 'mail-close',
  shared_mail_list: 'read',
  subagents_list: 'read',
  subagent_transcript: 'read',
  request_user: 'add',
  telegram_send: 'mail-send',
  share_file: 'mail-send',
  withdraw_user_request: 'remove',
  processes: 'read',
  stop_process: 'remove',
  clean_tmp: 'remove',
  verify_task: 'add',
  skills_list: 'read',
  skill_read: 'read',
  plan_stacks: 'add',
  plan_ready: 'add',
  doc_write: 'replace',
  propose_skills: 'add',
  dispatch_task: 'add',
  developer_control: 'interrupt',
  set_heartbeat: 'set',
  trigger_add: 'add',
  trigger_list: 'read',
  servers_list: 'read',
  server_resolve: 'read',
  trigger_remove: 'remove',
  report: 'add',
};

test('every tool is classified here, by name', () => {
  assert.deepEqual(TOOLS.map((t) => t.name).sort(), Object.keys(EXPECTED).sort(), 'a tool was added or removed: classify it in EXPECTED');
});

test('each role sees all four hints on every tool, as booleans matching what the tool does', async () => {
  const p = db.projects.create('annotations', join(process.env.SELFDRIVE_HOME!, 'p'), {} as any);
  const seen = new Set<string>();
  for (const role of ['manager', 'developer', 'auditor'] as const) {
    const server = buildMcpServer(p.id, role);
    const client = new Client({ name: 'test', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const { tools } = await client.listTools();
    assert.ok(tools.length > 5, `control: ${role} gets its tools over MCP`);
    for (const tool of tools) {
      const kind = EXPECTED[tool.name];
      assert.ok(kind, `${tool.name} is classified`);
      const an = tool.annotations ?? {};
      for (const k of ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'] as const)
        assert.equal(typeof an[k], 'boolean', `${role}/${tool.name}: ${k} must be an explicit boolean`);
      assert.deepEqual([an.readOnlyHint, an.destructiveHint, an.idempotentHint, an.openWorldHint], HINTS[kind], `${tool.name} should be ${kind}`);
      seen.add(tool.name);
    }
    await client.close();
    await server.close();
  }
  assert.deepEqual([...seen].sort(), Object.keys(EXPECTED).sort(), 'every tool is offered to at least one role');
});
