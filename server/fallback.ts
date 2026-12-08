import { parseResetText } from './usage.ts';
import { t } from './i18n.ts';

/**
 * Why an agent's turn failed, in four classes, from what each CLI actually reports:
 *  - Claude Code: the StopFailure hook's `error` (rate_limit, overloaded, server_error, authentication_failed,
 *    billing_error, invalid_request, max_output_tokens, unknown) plus the message text;
 *  - Codex app-server: codexErrorInfo (generated protocol types: usageLimitExceeded, serverOverloaded, unauthorized…);
 *  - anything else (opencode over ACP, a custom CLI): the error text.
 *
 *   transient → retry the same agent with backoff, then the next link of the chain
 *   limit     → the next link (or pause until the reset when there is none)
 *   auth      → the next link at once; the user has to sign in again
 *   task      → not the provider's fault; the chain stays (except an unknown model: next link)
 */
export type FailureKind = 'transient' | 'limit' | 'auth' | 'task';
export interface Failure {
  kind: FailureKind;
  /** the CLI's own code, for the log */
  code: string;
  text: string;
  resetsAt: number | null;
  /** the configured model does not exist (here): another link can still work */
  badModel?: boolean;
}

/** Backoff before each retry of the same agent; after the last one the chain moves on. */
// Overrides (tests only) must contain only usable delays: a NaN or zero would schedule an immediate retry
// and still count as another attempt, so filter once and use the filtered list for both retries and their cap.
const override = (process.env.SELFDRIVE_RETRY_DELAYS ?? '')
  .split(',')
  .map(Number)
  .filter((n) => Number.isFinite(n) && n > 0);
export const RETRY_DELAYS = override.length ? override : [30_000, 120_000, 300_000];
export const MAX_LINKS = 5;

const LIMIT_TEXT = /hit your .*limit|usage limit|limit reached|quota|insufficient[_ ]?(credit|balance|funds|quota)|out of credits|spend limit|budget exceeded/i;
const AUTH_TEXT = /\b(401|403)\b|unauthori[sz]ed|authentication|not logged in|invalid (api )?key|log ?in again|forbidden|billing/i;
const TRANSIENT_TEXT = /\b(429|500|502|503|504|529)\b|overloaded|rate.?limit|too many requests|timed? ?out|timeout|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|socket hang up|network|temporarily|unavailable|internal server error|stream (disconnected|error)/i;
const MODEL_TEXT = /model.{0,40}(not found|does not exist|not available|unknown|invalid)|unknown model|no such model/i;

/** Claude Code: StopFailure `error` + the text around it (last message, error details, screen). */
export function classifyClaude(error: string, text: string): Failure {
  const e = String(error || '').toLowerCase();
  // The CLI's explicit auth/billing code wins over generic limit wording: it needs a credential fix, not a fallback link.
  if (e === 'authentication_failed' || e === 'billing_error') return { kind: 'auth', code: e, text: firstLine(text) || e, resetsAt: null };
  const limitLine = text.split('\n').find((l) => LIMIT_TEXT.test(l)) ?? '';
  if (limitLine) return { kind: 'limit', code: e || 'limit', text: limitLine.trim(), resetsAt: parseResetText(limitLine) ?? parseResetText(text) };
  // Claude also calls a timed quota a rate_limit ("Rate limit exceeded · try again at 3:45 PM"): wait for the
  // reset/fall back instead of retrying this exhausted CLI. A bare 429 has no reset and stays transient.
  if (e === 'rate_limit') {
    const resetLine = text.split('\n').find((l) => parseResetText(l));
    if (resetLine) return { kind: 'limit', code: e, text: resetLine.trim(), resetsAt: parseResetText(resetLine) };
  }
  if (e === 'rate_limit' || e === 'overloaded' || e === 'overloaded_error' || e === 'server_error' || e === 'unknown' || !e)
    return { kind: 'transient', code: e || 'unknown', text: firstLine(text) || e || 'API error', resetsAt: null };
  if (e === 'invalid_request' && MODEL_TEXT.test(text)) return { kind: 'task', code: e, text: firstLine(text), resetsAt: null, badModel: true };
  return { kind: 'task', code: e, text: firstLine(text) || e, resetsAt: null };
}

const CODEX_LIMIT = new Set(['usageLimitExceeded', 'apiKeySpendLimitExceeded', 'projectSpendLimitExceeded', 'organizationSpendLimitExceeded', 'sessionBudgetExceeded']);
const CODEX_TRANSIENT = new Set([
  'rateLimitExceeded',
  'serverOverloaded',
  'flexUnavailable',
  'policyCapacityUnavailable',
  'httpConnectionFailed',
  'responseStreamConnectionFailed',
  'responseStreamDisconnected',
  'responseTooManyFailedAttempts',
]);

/** Codex: codexErrorInfo is a string or a one-key object ({ httpConnectionFailed: {...} }). */
export function classifyCodex(info: unknown, message: string): Failure {
  const code = typeof info === 'string' ? info : info && typeof info === 'object' ? Object.keys(info)[0] ?? 'other' : 'other';
  const text = firstLine(message) || code;
  if (CODEX_LIMIT.has(code)) return { kind: 'limit', code, text, resetsAt: parseResetText(message) };
  if (code === 'unauthorized') return { kind: 'auth', code, text, resetsAt: null };
  // An upstream/internal error can carry provider-specific limit, auth or model text. Classify that text;
  // only an otherwise opaque internal-server error stays transient.
  if (code === 'internalServerError') {
    const byText = classifyText(message, code);
    if (byText.kind === 'task' && !byText.badModel) return { kind: 'transient', code, text, resetsAt: null };
    return byText;
  }
  if (CODEX_TRANSIENT.has(code)) return { kind: 'transient', code, text, resetsAt: null };
  if (code === 'modelNotFound') return { kind: 'task', code, text, resetsAt: null, badModel: true };
  if (code === 'other') return classifyText(message, code);
  return { kind: 'task', code, text, resetsAt: null };
}

/** Any CLI by its error text (opencode, custom ACP agents, crashes). */
export function classifyText(text: string, code = 'error'): Failure {
  const t = String(text ?? '');
  const line = firstLine(t) || code;
  if (LIMIT_TEXT.test(t)) return { kind: 'limit', code, text: line, resetsAt: parseResetText(t) };
  if (MODEL_TEXT.test(t)) return { kind: 'task', code, text: line, resetsAt: null, badModel: true };
  if (AUTH_TEXT.test(t)) return { kind: 'auth', code, text: line, resetsAt: null };
  if (TRANSIENT_TEXT.test(t)) return { kind: 'transient', code, text: line, resetsAt: null };
  return { kind: 'task', code, text: line, resetsAt: null };
}

const firstLine = (s: string) =>
  String(s ?? '')
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean)
    ?.slice(0, 240) ?? '';

/** One-liners for the chat (interface language). */
export function kindLabel(kind: FailureKind): string {
  switch (kind) {
    case 'transient':
      return t('geçici API hatası');
    case 'limit':
      return t('kullanım limiti');
    case 'auth':
      return t('giriş / yetki hatası');
    default:
      return t('görev hatası');
  }
}
