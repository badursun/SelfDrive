import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from './config.ts';
import * as db from './db.ts';
import { adapterInfo } from './adapters/registry.ts';
import { t } from './i18n.ts';

/**
 * Model facts for the picker: the models each CLI offers here, joined with the public models.dev catalog
 * (price per 1M tokens, context window, reasoning, release date — the catalog opencode itself uses), plus how
 * often SelfDrive saw each one hit a limit. Subscription quotas per model are not published anywhere, so the
 * observed limit hits stand in for them.
 */
const CATALOG = join(DATA_DIR, 'models-dev.json');
const URL = 'https://models.dev/api.json';
const DAY = 86400_000;

type Catalog = Record<string, { name?: string; models: Record<string, any> }>;
let mem: { at: number; data: Catalog } | null = null;

async function catalog(): Promise<Catalog | null> {
  if (mem && Date.now() - mem.at < DAY) return mem.data;
  const fresh = existsSync(CATALOG) && Date.now() - statSync(CATALOG).mtimeMs < DAY;
  let fetched = false;
  if (!fresh) {
    try {
      const res = await fetch(URL, { signal: AbortSignal.timeout(20_000) });
      if (res.ok) {
        const text = await res.text();
        JSON.parse(text); // only keep what parses
        writeFileSync(CATALOG, text);
        fetched = true;
      }
    } catch {}
  }
  try {
    const data: Catalog = JSON.parse(readFileSync(CATALOG, 'utf8'));
    // A failed refresh may serve stale facts, but must not start a new cache lifetime.
    if (fresh || fetched) mem = { at: Date.now(), data };
    return data;
  } catch {
    return null;
  }
}

export interface ModelRow {
  id: string;
  label: string;
  /** catalog entry found */
  known: boolean;
  provider: string | null;
  name: string | null;
  context: number | null;
  output: number | null;
  reasoning: boolean | null;
  /** USD per 1M tokens */
  cost: { input: number; output: number; cacheRead: number | null } | null;
  release: string | null;
  /** how this CLI pays: a subscription's quota, or per-token API billing, or unknown */
  billing: 'subscription' | 'api' | 'unknown';
  limits7d: number;
  limits30d: number;
}

const ALIASES = ['fable', 'opus', 'sonnet', 'haiku'];

function find(cat: Catalog, adapter: string, id: string): { provider: string; m: any } | null {
  const pick = (prov: string, mid: string) => {
    const ms = cat[prov]?.models;
    if (!ms) return null;
    if (ms[mid]) return { provider: prov, m: ms[mid] };
    // Dated ids (claude-opus-4-5-20251101) and the like: several keys may be a prefix of the
    // requested id. The longest one is the most specific match; do not let a shorter family key
    // win just because it appears first in the catalog.
    // Only a key that is a prefix of the requested id describes it. The reverse (`k.startsWith(mid)`)
    // matches sibling models too (requested gpt-5.4, catalog gpt-5.4-nano) and, with longest-wins,
    // hands the row another model's context window and price. Unknown is the honest answer there.
    let hit: [string, any] | null = null;
    for (const [k, v] of Object.entries(ms)) {
      if (mid.startsWith(k) && (!hit || k.length > hit[0].length)) hit = [k, v];
    }
    return hit ? { provider: prov, m: hit[1] } : null;
  };
  if (adapter === 'claude') {
    if (ALIASES.includes(id)) {
      // an alias means the newest model of that family
      const ms = Object.entries(cat.anthropic?.models ?? {})
        .filter(([k]) => k.includes(id))
        .sort((a, b) => String(b[1].release_date ?? '').localeCompare(String(a[1].release_date ?? '')));
      return ms[0] ? { provider: 'anthropic', m: ms[0][1] } : null;
    }
    return pick('anthropic', id);
  }
  if (adapter === 'codex') return pick('openai', id);
  if (id.includes('/')) {
    const [prov, ...rest] = id.split('/');
    return pick(prov, rest.join('/'));
  }
  return null;
}

export async function modelsFor(adapterId: string): Promise<ModelRow[]> {
  const info = (await adapterInfo()).find((a) => a.id === adapterId);
  if (!info) throw new Error(t('bilinmeyen araç'));
  const cat = await catalog();
  const lim = db.kv.get<Record<string, number[]>>('modelLimits') ?? {};
  const now = Date.now();
  return info.models.map((mo) => {
    const f = cat ? find(cat, adapterId, mo.id) : null;
    const m = f?.m;
    const hits = lim[`${adapterId}:${mo.id}`] ?? [];
    // Claude Code and Codex run on the user's Claude / ChatGPT subscription; in opencode it depends on the provider:
    // OpenCode Go is a subscription (catalog prices are list prices for reference), the others bill per token
    const billing: ModelRow['billing'] =
      adapterId === 'claude' || adapterId === 'codex' || f?.provider === 'opencode-go' ? 'subscription' : f ? 'api' : 'unknown';
    return {
      id: mo.id,
      label: mo.label,
      known: !!m,
      provider: f?.provider ?? null,
      name: m?.name ?? null,
      context: m?.limit?.context ?? null,
      output: m?.limit?.output ?? null,
      reasoning: typeof m?.reasoning === 'boolean' ? m.reasoning : null,
      cost: m?.cost ? { input: Number(m.cost.input ?? 0), output: Number(m.cost.output ?? 0), cacheRead: m.cost.cache_read ?? null } : null,
      release: m?.release_date ?? null,
      billing,
      limits7d: hits.filter((t) => t > now - 7 * DAY).length,
      // Only the model that just hit a limit is pruned by the writer; old hits on other models stay in kv.
      limits30d: hits.filter((t) => t > now - 30 * DAY).length,
    };
  });
}
