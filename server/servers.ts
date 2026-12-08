import type { ServerTarget } from './types.ts';

/**
 * A project's servers, and the one rule agents need: a deploy or server command goes to a server the user recorded,
 * picked by the name the user said. Matching is forgiving about case, Turkish letters and suffixes ("Ahmet'e",
 * "ahmetin sunucusu"), strict about ambiguity: two candidates are never settled by a guess.
 */
const fold = (s: string) =>
  s
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşü]/g, (ch) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' })[ch]!)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’`]/g, ' ')
    .replace(/[^a-z0-9.\-_ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const names = (s: ServerTarget) => [s.name, ...s.aliases].map(fold).filter(Boolean);

export interface Resolution {
  match: ServerTarget | null;
  candidates: ServerTarget[];
}

export function resolveServer(servers: ServerTarget[], query: string): Resolution {
  const q = fold(query);
  if (!q) return { match: null, candidates: [] };
  // 1. exact name / alias / host / id
  const exact = servers.filter((s) => names(s).includes(q) || fold(s.host) === q || s.id === query.trim());
  if (exact.length === 1) return { match: exact[0], candidates: exact };
  if (exact.length > 1) return { match: null, candidates: exact };
  // 2. every word of a name or alias appears as the start of a word in the query ("ahmet'e yükle" -> "ahmet")
  const words = q.split(' ');
  const covered = (n: string) => n.split(' ').every((w) => words.some((qw) => qw.startsWith(w)));
  const partial = servers.filter((s) => names(s).some(covered));
  if (partial.length === 1) return { match: partial[0], candidates: partial };
  if (partial.length > 1) {
    // the longest matching name wins only when it is strictly more specific than every other candidate
    const best = (s: ServerTarget) => Math.max(...names(s).filter(covered).map((n) => n.split(' ').length));
    const top = Math.max(...partial.map(best));
    const winners = partial.filter((s) => best(s) === top);
    return winners.length === 1 ? { match: winners[0], candidates: partial } : { match: null, candidates: partial };
  }
  // 3. the query is the start of a name ("ahm")
  const prefix = servers.filter((s) => names(s).some((n) => n.startsWith(q)));
  return prefix.length === 1 ? { match: prefix[0], candidates: prefix } : { match: null, candidates: prefix };
}

const ENV = { production: 'PRODUCTION', staging: 'staging', test: 'test', other: 'other' } as const;

export function describeServer(s: ServerTarget): string {
  const ssh = s.host ? `ssh ${s.keyPath ? `-i "${s.keyPath}" ` : ''}${s.port ? `-p ${s.port} ` : ''}${s.user ? `${s.user}@` : ''}${s.host}` : '';
  return [
    `${s.name} [${ENV[s.env]}]${s.aliases.length ? ` (also: ${s.aliases.join(', ')})` : ''} id=${s.id}`,
    s.host && `  host: ${s.host}${s.port ? `:${s.port}` : ''}${s.user ? ` user ${s.user}` : ''}`,
    ssh && `  connect: ${ssh}`,
    s.path && `  folder: ${s.path}`,
    s.deploy.trim() && `  deploy:\n${s.deploy.trim().replace(/^/gm, '    ')}`,
    s.notes.trim() && `  notes:\n${s.notes.trim().replace(/^/gm, '    ')}`,
  ]
    .filter(Boolean)
    .join('\n');
}

/** One line per server for the system prompt: names and environment only, the tool gives the details. */
export function serversPromptSection(servers: ServerTarget[], role: string): string {
  const ask = role === 'manager' ? 'ask the user (request_user)' : 'ask the manager (ask_manager)';
  if (!servers.length)
    return `
## Servers
No server is recorded for this project in SelfDrive. If you are asked to deploy or to work on a server, do not guess one:
${ask} where, and mention that servers can be recorded in SelfDrive (Ajanlar > Sunucular) so the next time is clear.
`;
  return `
## Servers of this project (recorded by the user)
${servers.map((s) => `- ${s.name} [${ENV[s.env]}]${s.aliases.length ? ` also called: ${s.aliases.join(', ')}` : ''}`).join('\n')}
Deploys and server work go only to these. Turn the name the user used into a server with server_resolve (it knows the aliases
and gives host, folder and deploy steps). If it fits none or more than one, ${ask}; never pick a target by guessing.
Say which server you acted on in your report; be extra careful on PRODUCTION.
`;
}
