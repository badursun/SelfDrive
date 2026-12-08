import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { classifyClaude, classifyCodex, classifyText } from '../../server/fallback.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

test('Claude: a usage limit with a reset time is a limit, a bare rate_limit/overload is transient', () => {
  const l = classifyClaude('rate_limit', "You've hit your session limit · resets 3:45pm");
  assert.equal(l.kind, 'limit');
  assert.ok(l.resetsAt);
  assert.equal(classifyClaude('rate_limit', 'API Error: 429 Too Many Requests').kind, 'transient');
  const timedRate = classifyClaude('rate_limit', 'Rate limit exceeded · try again at 3:45 PM');
  assert.equal(timedRate.kind, 'limit', 'a rate limit with a reset time must wait or fall back');
  assert.ok(timedRate.resetsAt, 'the reset time must be parsed for the wait');
  assert.equal(classifyClaude('overloaded', 'API Error: 529 overloaded').kind, 'transient');
  assert.equal(classifyClaude('server_error', '').kind, 'transient');
});

test('Claude: auth and billing go to the next link; a bad model is a task error with badModel', () => {
  assert.equal(classifyClaude('authentication_failed', 'Please run /login').kind, 'auth');
  assert.equal(classifyClaude('billing_error', 'credit balance too low').kind, 'auth');
  // The explicit CLI code wins over generic limit wording: billing needs a sign-in/credential fix, not a fallback link.
  assert.equal(classifyClaude('billing_error', 'billing hard limit reached').kind, 'auth');
  const m = classifyClaude('invalid_request', 'model: claude-foo not found');
  assert.equal(m.kind, 'task');
  assert.equal(m.badModel, true);
  assert.equal(classifyClaude('max_output_tokens', 'too long').kind, 'task');
});

test('Codex: codexErrorInfo strings and tagged objects', () => {
  assert.equal(classifyCodex('usageLimitExceeded', 'You have hit your usage limit').kind, 'limit');
  assert.equal(classifyCodex('serverOverloaded', 'overloaded').kind, 'transient');
  assert.equal(classifyCodex({ responseStreamDisconnected: { httpStatusCode: 502 } }, 'stream disconnected').kind, 'transient');
  assert.equal(classifyCodex('unauthorized', '401').kind, 'auth');
  assert.equal(classifyCodex('modelNotFound', 'no such model').badModel, true);
  assert.equal(classifyCodex('contextWindowExceeded', 'too big').kind, 'task');
});

test('Any CLI by text (opencode over ACP)', () => {
  assert.equal(classifyText('Error: 429 rate limit exceeded, try again').kind, 'transient');
  assert.equal(classifyText('Insufficient balance on your account').kind, 'limit');
  assert.equal(classifyText('401 Unauthorized: invalid api key').kind, 'auth');
  assert.equal(classifyText('ProviderModelNotFoundError: model glm-9 not found').kind, 'task');
  assert.equal(classifyText('TypeError: cannot read x').kind, 'task');
});

test('retry delay overrides ignore invalid entries instead of scheduling zero-delay retries', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'sd-retry-delays-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const read = (value: string): number[] =>
    JSON.parse(
      execFileSync(
        process.execPath,
        ['--import', 'tsx', '-e', "import('./server/fallback.ts').then((m) => console.log(JSON.stringify(m.RETRY_DELAYS)))"],
        {
          cwd: ROOT,
          encoding: 'utf8',
          env: { ...process.env, SELFDRIVE_HOME: home, SELFDRIVE_RETRY_DELAYS: value },
        },
      ).trim(),
    );

  assert.deepEqual(read('1000,2000'), [1000, 2000], 'control: valid overrides are used as given');
  assert.deepEqual(read('1000,abc,0'), [1000], 'an invalid entry must not become a NaN or zero-delay retry');
});
