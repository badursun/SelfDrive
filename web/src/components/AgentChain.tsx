import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Brain, ChevronsUpDown, Crown, Loader2, Plus, Search, Trash2 } from 'lucide-react';
import type { AgentConfig, AgentLink, Project, Role } from '../../../server/types.ts';
import { api } from '../api.ts';
import { useStore } from '../store.ts';
import { Modal, ModalFooter } from './bits.tsx';
import { t } from '../i18n.tsx';

const MAX_LINKS = 5;

interface ModelRow {
  id: string;
  label: string;
  known: boolean;
  provider: string | null;
  name: string | null;
  context: number | null;
  output: number | null;
  reasoning: boolean | null;
  cost: { input: number; output: number; cacheRead: number | null } | null;
  release: string | null;
  billing: 'subscription' | 'api' | 'unknown';
  limits7d: number;
  limits30d: number;
}

const ctx = (n: number | null) => (n == null ? '—' : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}M` : `${Math.round(n / 1000)}K`);
const usd = (n: number) => (n === 0 ? '0' : n < 1 ? n.toFixed(2).replace(/0$/, '') : n % 1 ? n.toFixed(1) : String(n));
const BILL_TR = { subscription: t('abonelik'), api: 'API', unknown: '?' } as const;
const ROLE_LABEL: Record<Role, string> = { manager: t('Yönetici'), developer: t('Yazılımcı'), auditor: t('Denetçi') };

/** Role settings: the primary and up to four backups, in order. */
export function AgentSettings({ project, role, onClose }: { project: Project; role: Role; onClose: () => void }) {
  const adapters = useStore((s) => s.adapters);
  const start = project.settings.agents[role];
  const [links, setLinks] = useState<AgentLink[]>(() => {
    const { fallbacks, ...primary } = start;
    return [primary, ...(fallbacks ?? [])];
  });
  const [picking, setPicking] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wantView = role === 'manager' ? 'chat' : 'terminal';

  const set = (i: number, patch: Partial<AgentLink>) => setLinks(links.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= links.length) return;
    const n = [...links];
    [n[i], n[j]] = [n[j], n[i]];
    setLinks(n);
  };
  const addLink = () => {
    const used = new Set(links.map((l) => l.adapter));
    const a = adapters.find((x) => x.installed && !used.has(x.id)) ?? adapters.find((x) => x.installed) ?? adapters[0];
    setLinks([...links, { adapter: a.id, model: null, effort: null, permission: permFor(a.id, a.defaultPermission) }]);
  };
  const permFor = (adapter: string, def: string) => (adapter === 'codex' && role === 'developer' ? 'full-auto' : def);

  const save = async () => {
    try {
      const [primary, ...fallbacks] = links;
      const cfg: AgentConfig = { ...primary, fallbacks };
      await api('PATCH', `/projects/${project.id}`, { settings: { ...project.settings, agents: { ...project.settings.agents, [role]: cfg } } });
      onClose();
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <Modal title={t('Ajan ve yedekleri')} subtitle={`${ROLE_LABEL[role]} · ${project.name}`} icon={<Crown />} size="lg" onClose={onClose}>
      <div className="chain">
        <p className="small muted chain-intro">
          {t(
            'Ana ajan bir API hatasıyla durursa SelfDrive önce aynı ajanla birkaç kez yeniden dener (30 sn, 2 dk, 5 dk). Olmazsa, ya da limit dolduysa veya giriş düştüyse, sıradaki yedeğe geçer ve ona bir devir notu verir (görev, son durum, değişen dosyalar). Görev bitince ana ajana döner.',
          )}
        </p>
        {links.map((l, i) => {
          const a = adapters.find((x) => x.id === l.adapter);
          const model = a?.models.find((m) => m.id === l.model);
          const efforts = model?.efforts?.length ? model.efforts : (a?.efforts ?? []);
          const perm = a?.permissions.find((p) => p.id === l.permission);
          return (
            <div key={i} className={`chain-link ${i === 0 ? 'primary' : ''}`}>
              <div className="chain-rank">
                <span className="chain-n">{i + 1}</span>
                <span className="small muted">{i === 0 ? t('Ana') : t('Yedek')}</span>
              </div>
              <div className="chain-fields">
                <select
                  value={l.adapter}
                  onChange={(e) => {
                    const na = adapters.find((x) => x.id === e.target.value)!;
                    set(i, { adapter: na.id, model: null, effort: null, permission: permFor(na.id, na.defaultPermission) });
                  }}
                  title={t('Uygulama')}
                >
                  {adapters.map((x) => (
                    <option key={x.id} value={x.id} disabled={!x.installed}>
                      {x.name}
                      {!x.installed ? ` — ${t('kurulu değil')}` : ''}
                      {x.installed && !x.views.includes(wantView) ? ` — ${x.views[0]}` : ''}
                    </option>
                  ))}
                </select>
                <button className="chain-model" onClick={() => setPicking(i)} title={t('Model seç: güç, bağlam, fiyat')}>
                  <span>{l.model ?? t('varsayılan model')}</span>
                  <ChevronsUpDown />
                </button>
                {efforts.length > 0 && (
                  <select value={l.effort ?? ''} onChange={(e) => set(i, { effort: e.target.value || null })} title={t('Düşünme seviyesi')}>
                    <option value="">{t('effort: varsayılan')}</option>
                    {efforts.map((e) => (
                      <option key={e} value={e}>
                        effort: {e}
                      </option>
                    ))}
                  </select>
                )}
                <select value={l.permission} onChange={(e) => set(i, { permission: e.target.value })} title={t('Yetki modu')} className={perm?.dangerous ? 'danger-sel' : ''}>
                  {a?.permissions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                      {p.dangerous ? ` — ${t('onay istemez')}` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="chain-acts">
                {i > 0 && (
                  <button className="ghost icon" onClick={() => move(i, -1)} title={t('Yukarı')}>
                    <ArrowUp />
                  </button>
                )}
                {i > 0 && i < links.length - 1 && (
                  <button className="ghost icon" onClick={() => move(i, 1)} title={t('Aşağı')}>
                    <ArrowDown />
                  </button>
                )}
                {i > 0 && (
                  <button className="ghost icon" onClick={() => setLinks([links[i], ...links.filter((_, j) => j !== i)])} title={t('Ana yap')}>
                    <Crown />
                  </button>
                )}
                {i > 0 && (
                  <button className="ghost icon danger" onClick={() => setLinks(links.filter((_, j) => j !== i))} title={t('Yedeği kaldır')}>
                    <Trash2 />
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {links.length < MAX_LINKS ? (
          <button className="ghost with-icon chain-add" onClick={addLink}>
            <Plus /> {t('Yedek ekle ({count}/{max})', { count: links.length, max: MAX_LINKS })}
          </button>
        ) : (
          <div className="small muted">{t('En fazla {n} halka.', { n: MAX_LINKS })}</div>
        )}
        {role === 'auditor' && (
          <div className="small muted">{t('İpucu: denetçinin yazılımcıdan farklı bir sağlayıcıda olması, ikisinin aynı kör noktaları paylaşmasını önler.')}</div>
        )}
        <small className="muted">{t('Ana ajanı değiştirmek, çalışıyorsa onu aynı oturumla yeniden başlatır; yalnızca yedekleri değiştirmek çalışan ajana dokunmaz.')}</small>
        {error && <div className="error">{error}</div>}
        <ModalFooter>
          <button onClick={onClose}>{t('Vazgeç')}</button>
          <button className="primary" onClick={save}>
            {t('Kaydet')}
          </button>
        </ModalFooter>
      </div>
      {picking !== null && (
        <ModelPicker
          adapter={links[picking].adapter}
          value={links[picking].model}
          onPick={(m) => (set(picking, { model: m, effort: null }), setPicking(null))}
          onClose={() => setPicking(null)}
        />
      )}
    </Modal>
  );
}

type SortKey = 'name' | 'context' | 'cost' | 'release' | 'limits';

/** Pick a model with the facts side by side: context, reasoning, price per 1M tokens, release, observed limit hits. */
function ModelPicker({ adapter, value, onPick, onClose }: { adapter: string; value: string | null; onPick: (m: string | null) => void; onClose: () => void }) {
  const adapters = useStore((s) => s.adapters);
  const name = adapters.find((a) => a.id === adapter)?.name ?? adapter;
  const [rows, setRows] = useState<ModelRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ k: SortKey; desc: boolean }>({ k: 'release', desc: true });
  const [subOnly, setSubOnly] = useState(false);
  const [custom, setCustom] = useState('');
  useEffect(() => {
    void api<ModelRow[]>('GET', `/models/${adapter}`)
      .then(setRows)
      .catch((e) => setErr(e.message));
  }, [adapter]);
  const hasSub = rows?.some((r) => r.billing === 'subscription') && rows?.some((r) => r.billing !== 'subscription');
  const shown = useMemo(() => {
    const f = q.trim().toLowerCase();
    const list = (rows ?? []).filter((r) => (!f || `${r.id} ${r.name ?? ''} ${r.provider ?? ''}`.toLowerCase().includes(f)) && (!subOnly || r.billing === 'subscription'));
    const val = (r: ModelRow): number | string =>
      sort.k === 'name' ? r.id : sort.k === 'context' ? (r.context ?? -1) : sort.k === 'cost' ? (r.cost ? r.cost.input + r.cost.output : Infinity) : sort.k === 'limits' ? r.limits7d : (r.release ?? '');
    return [...list].sort((a, b) => {
      const x = val(a),
        y = val(b);
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return sort.desc ? -c : c;
    });
  }, [rows, q, sort, subOnly]);
  const head = (k: SortKey, label: string, title?: string) => (
    <th className={sort.k === k ? 'on' : ''} onClick={() => setSort({ k, desc: sort.k === k ? !sort.desc : k !== 'name' && k !== 'cost' })} title={title}>
      {label}
      {sort.k === k ? (sort.desc ? ' ↓' : ' ↑') : ''}
    </th>
  );
  return (
    <Modal title={t('Model seç')} subtitle={name} icon={<Brain />} size="lg" onClose={onClose}>
      <div className="mp">
        <div className="mp-tools">
          <span className="fx-filter">
            <Search />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('model ara…')} />
          </span>
          {hasSub && (
            <label className="small mp-check">
              <input type="checkbox" checked={subOnly} onChange={(e) => setSubOnly(e.target.checked)} /> {t('yalnızca abonelik')}
            </label>
          )}
        </div>
        {err && <div className="mesh-err">{err}</div>}
        {!rows && !err && (
          <div className="muted small">
            <Loader2 className="spin" /> {t('Modeller ve katalog alınıyor…')}
          </div>
        )}
        {rows && (
          <div className="mp-table-wrap">
            <table className="mp-table">
              <thead>
                <tr>
                  {head('name', t('Model'))}
                  {head('context', t('Bağlam'), t('Bağlam penceresi (token)'))}
                  <th title={t('Akıl yürütme (reasoning)')}>{t('Akıl')}</th>
                  {head('cost', t('$/1M girdi · çıktı'), t('Liste fiyatı, 1 milyon token başına (models.dev)'))}
                  {head('release', t('Çıkış'))}
                  {head('limits', t('Limit 7g'), t("SelfDrive'ın bu modelde gördüğü limit sayısı (son 7 gün)"))}
                  <th>{t('Ödeme')}</th>
                </tr>
              </thead>
              <tbody>
                <tr className={value == null ? 'sel' : ''} onClick={() => onPick(null)}>
                  <td colSpan={7} className="muted">
                    {t('Varsayılan model (aracın kendi seçimi)')}
                  </td>
                </tr>
                {shown.map((r) => (
                  <tr key={r.id} className={value === r.id ? 'sel' : ''} onClick={() => onPick(r.id)}>
                    <td>
                      <div className="mp-id">{r.id}</div>
                      {r.name && r.name !== r.id && <div className="mp-sub">{r.name}</div>}
                    </td>
                    <td>{ctx(r.context)}</td>
                    <td>{r.reasoning ? <Brain className="mp-brain" /> : r.reasoning === false ? '—' : ''}</td>
                    <td className="mp-cost">{r.cost ? `${usd(r.cost.input)} · ${usd(r.cost.output)}` : '—'}</td>
                    <td className="muted">{r.release ?? '—'}</td>
                    <td className={r.limits7d ? 'warn-text' : 'muted'}>{r.limits7d || '—'}</td>
                    <td>
                      <span className={`mp-bill b-${r.billing}`}>{BILL_TR[r.billing]}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="small muted">
          {t(
            'Fiyatlar models.dev liste fiyatıdır (USD / 1M token). Abonelikle çalışan araçlarda (Claude Code, Codex, OpenCode Go) ücret yerine aboneliğin limitinden düşer; aboneliklerin model başına limitleri yayımlanmadığı için "Limit 7g" SelfDrive\'ın gördüğünü gösterir.',
          )}
        </div>
        <div className="mesh-row">
          <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder={t('listede yoksa model kimliğini yaz')} />
          <button disabled={!custom.trim()} onClick={() => onPick(custom.trim())}>
            {t('Bunu kullan')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
