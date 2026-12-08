import * as db from './db.ts';
import type { GuardAction, GuardHit, GuardRule, Role } from './types.ts';

/**
 * Destructive-command guard. Every shell command an agent is about to run (Claude and Codex PreToolUse hooks, in any
 * permission mode including bypass) is matched against these rules:
 *  - allow: nothing happens;
 *  - warn: the first attempt is refused with a "this is destructive, are you sure?" reason; the very same command
 *    run again by the same agent within RETRY_MS goes through (the agent had to stop and look once);
 *  - block: always refused.
 * Not a sandbox: a command hidden in a script file is not seen. It is a brake against a careless prune or DROP.
 */
export const RETRY_MS = 10 * 60_000;

const B = (id: string, label: string, pattern: string, action: GuardAction): GuardRule => ({ id, label, pattern, action, builtin: true });

/** Built-in rules and their defaults: the catastrophic, hard-to-undo ones warn, everything else is allowed. */
export const BUILTIN_RULES: GuardRule[] = [
  B('docker-prune', 'docker … prune (system, volume, image, builder, container, network)', String.raw`\bdocker\s+(?:(?:system|volume|image|builder|container|network|buildx)\s+)?prune\b`, 'warn'),
  B('compose-down-volumes', 'docker compose down -v (volumes are deleted)', String.raw`\bdocker[\s-]compose\b[^;&|]*\bdown\b[^;&|]*\s(?:-v|--volumes)\b`, 'warn'),
  B('sql-drop', 'DROP DATABASE / SCHEMA / TABLE, dropdb, dropDatabase()', String.raw`\bdrop\s+(?:database|schema|table)\b|\bdropdb\b|\.dropDatabase\s*\(`, 'warn'),
  B('sql-truncate', 'TRUNCATE (table contents are deleted)', String.raw`\btruncate\s+(?:table\s+)?[\w"\x60.]+\s*(?:;|cascade|restart|$|['"])`, 'warn'),
  B('redis-flush', 'Redis FLUSHALL / FLUSHDB', String.raw`\bflush(?:all|db)\b`, 'warn'),
  B('git-force-push', 'git push --force / -f / +ref', String.raw`\bgit\s+push\b[^;&|]*(?:\s--force(?:-with-lease)?\b|\s-f\b|\s\+[\w/.-]+)`, 'warn'),
  B('sql-delete-all', 'DELETE FROM without WHERE', String.raw`\bdelete\s+from\s+[\w"\x60.]+\s*(?:;|$|['"])`, 'allow'),
  B('docker-volume-rm', 'docker volume rm', String.raw`\bdocker\s+volume\s+rm\b`, 'allow'),
  B('git-reset-hard', 'git reset --hard', String.raw`\bgit\s+reset\b[^;&|]*--hard\b`, 'allow'),
  B('git-clean', 'git clean -f (untracked files are deleted)', String.raw`\bgit\s+clean\b[^;&|]*\s-\w*f`, 'allow'),
  B('rm-recursive', 'rm -rf', String.raw`\brm\s+(?:-\w*r\w*f|-\w*f\w*r|-r\s+-f|-f\s+-r|--recursive)`, 'allow'),
  B('kill-force', 'kill -9, killall, pkill, lsof | xargs kill', String.raw`\bkill\s+-(?:9|KILL)\b|\bkillall\b|\bpkill\b|\blsof\b[^|;&]*\|\s*xargs\s+kill`, 'allow'),
  B('power', 'reboot / shutdown / poweroff', String.raw`(?:^|[;&|]\s*|\bsudo\s+|\bsystemctl\s+)(?:reboot|shutdown|halt|poweroff)\b`, 'allow'),
  B('firewall', 'ufw disable, iptables -F, nft flush ruleset', String.raw`\bufw\s+disable\b|\biptables\s+(?:-F|--flush)\b|\bnft\s+flush\s+ruleset\b`, 'allow'),
  B('infra-destroy', 'terraform destroy, kubectl delete, helm uninstall', String.raw`\bterraform\s+destroy\b|\bkubectl\s+delete\b|\bhelm\s+(?:uninstall|delete)\b`, 'allow'),
  B('package-publish', 'npm / pnpm / cargo publish, twine upload', String.raw`\b(?:npm|pnpm|yarn|cargo)\s+publish\b|\btwine\s+upload\b`, 'allow'),
  B('disk-wipe', 'mkfs, dd of=/dev/…, diskutil erase', String.raw`\bmkfs(?:\.\w+)?\b|\bdd\b[^;&|]*\bof=/dev/|\bdiskutil\s+(?:erase|zero|secureErase)`, 'allow'),
];

/** The rules as the user has them now: built-ins with the user's choice, then the user's own. */
export function guardRules(): GuardRule[] {
  const g = db.globalSettings.get().guard;
  return [
    ...BUILTIN_RULES.map((r) => ({ ...r, action: (['allow', 'warn', 'block'] as const).includes(g.rules[r.id] as GuardAction) ? g.rules[r.id] : r.action })),
    ...g.custom.filter((r) => r && r.id && r.pattern).map((r) => ({ ...r, builtin: false })),
  ];
}

function compile(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern, 'i');
  } catch {
    return null;
  }
}

/** The first rule that is not "allow" and matches the command. */
export function matchRule(command: string, rules = guardRules()): GuardRule | null {
  for (const r of rules) {
    if (r.action === 'allow') continue;
    if (compile(r.pattern)?.test(command)) return r;
  }
  return null;
}

/** The command a tool call would run, for shell-like tools (Claude Bash, Codex shell/exec), else null. */
export function commandOf(toolInput: any): string | null {
  if (!toolInput || typeof toolInput !== 'object') return null;
  const c = toolInput.command ?? toolInput.cmd;
  if (typeof c === 'string') return c;
  if (Array.isArray(c) && c.every((x) => typeof x === 'string')) return c.join(' ');
  return null;
}

const norm = (c: string) => c.replace(/\s+/g, ' ').trim();
/** Commands warned once, by project/role/command, waiting for the deliberate second attempt. */
const warned = new Map<string, number>();
const hits: GuardHit[] = [];
let listener: ((h: GuardHit) => void) | null = null;
export const onGuardHit = (fn: (h: GuardHit) => void) => (listener = fn);
export const guardHits = () => hits.slice();

export interface GuardVerdict {
  decision: 'allow' | 'deny';
  reason?: string;
  hit?: GuardHit;
}

export function checkCommand(
  who: { projectId: string; project: string; role: Role },
  command: string,
  now = Date.now(),
  rules = guardRules(),
): GuardVerdict {
  const rule = matchRule(command, rules);
  if (!rule) return { decision: 'allow' };
  for (const [k, ts] of warned) if (now - ts > RETRY_MS) warned.delete(k);
  const key = `${who.projectId}\u0000${who.role}\u0000${norm(command)}`;
  const record = (outcome: GuardHit['outcome']): GuardHit => {
    const h: GuardHit = { ts: now, projectId: who.projectId, project: who.project, role: who.role, ruleId: rule.id, rule: rule.label, action: rule.action, outcome, command: command.slice(0, 500) };
    hits.unshift(h);
    hits.length = Math.min(hits.length, 200);
    listener?.(h);
    return h;
  };
  if (rule.action === 'block') {
    return {
      decision: 'deny',
      hit: record('blocked'),
      reason:
        `[SelfDrive guard] Blocked by the user's guard rule "${rule.label}". The user does not allow agents to run this. ` +
        'Do not work around it (a script, another spelling, another tool). If it is really needed, explain why to the manager ' +
        '(ask_manager) or the user; they can run it themselves or change the rule in SelfDrive (Bekçi > Koruma).',
    };
  }
  if (warned.has(key)) {
    warned.delete(key);
    return { decision: 'allow', hit: record('passed') };
  }
  warned.set(key, now);
  return {
    decision: 'deny',
    hit: record('warned'),
    reason:
      `[SelfDrive guard] Stopped once: this command matches the user's destructive-command rule "${rule.label}". ` +
      'Before you go on, check: is this the right target (machine, server, container, database), is it what the task asks for, ' +
      'and what is lost for good? If you are sure, run exactly the same command again within 10 minutes and it will go ' +
      'through. If not, do not run it. This check comes from SelfDrive, set by the user.',
  };
}

/** The hook output both Claude and Codex understand. */
export function hookDeny(reason: string) {
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } };
}

/** Test helper. */
export function resetGuard() {
  warned.clear();
  hits.length = 0;
}
