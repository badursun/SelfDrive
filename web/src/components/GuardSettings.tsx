import { useEffect, useState } from 'react';
import { ChevronRight, Plus, Trash2 } from 'lucide-react';
import type { GuardAction, GuardHit, GuardRule, Project } from '../../../server/types.ts';
import { api } from '../api.ts';
import { useStore } from '../store.ts';
import { timeOf } from './bits.tsx';
import { roleName } from './AgentPromptModal.tsx';
import { t } from '../i18n.tsx';

const ACTIONS: [GuardAction, string, string][] = [
  ['allow', t('İzinli'), t('Karışılmaz')],
  ['warn', t('Uyar'), t('İlk denemede durdurulur; ajan aynı komutu tekrar çalıştırırsa geçer')],
  ['block', t('Yasak'), t('Her seferinde reddedilir')],
];
const OUTCOME = { warned: t('durduruldu'), passed: t('ikinci denemede geçti'), blocked: t('engellendi') } as const;

/**
 * Bekçi > Koruma: what happens when an agent is about to run a destructive command. Works for Claude and Codex
 * agents in every permission mode, bypass included; a reminder that makes the agent stop and look, not a sandbox.
 */
export function GuardSettings() {
  const [data, setData] = useState<{ rules: GuardRule[]; hits: GuardHit[] } | null>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ label: '', pattern: '', action: 'warn' as GuardAction });
  const [err, setErr] = useState<string | null>(null);
  const actions = useStore((s) => s.watchdog?.actions.length);

  useEffect(() => {
    void api<{ rules: GuardRule[]; hits: GuardHit[] }>('GET', '/guard').then(setData).catch(() => {});
  }, [actions]);

  if (!data) return null;
  const builtins = data.rules.filter((r) => r.builtin);
  const custom = data.rules.filter((r) => !r.builtin);
  const put = async (rules: Record<string, GuardAction>, list: GuardRule[]) => {
    setErr(null);
    try {
      setData(await api('PUT', '/guard', { rules, custom: list }));
    } catch (e: any) {
      setErr(e.message);
    }
  };
  const choices = () => Object.fromEntries(builtins.map((r) => [r.id, r.action]));
  const setAction = (r: GuardRule, a: GuardAction) =>
    r.builtin ? put({ ...choices(), [r.id]: a }, custom) : put(choices(), custom.map((c) => (c.id === r.id ? { ...c, action: a } : c)));
  const active = data.rules.filter((r) => r.action !== 'allow').length;

  const row = (r: GuardRule) => (
    <div key={r.id} className="guard-rule">
      <div className="guard-rule-text" title={r.pattern}>
        {r.label}
      </div>
      <div className="seg-row guard-seg">
        {ACTIONS.map(([a, label, hint]) => (
          <button key={a} className={`${r.action === a ? 'active' : ''} act-${a}`} title={hint} onClick={() => r.action !== a && void setAction(r, a)}>
            {label}
          </button>
        ))}
      </div>
      {!r.builtin && (
        <button className="ghost icon" title={t('Kuralı sil')} onClick={() => void put(choices(), custom.filter((c) => c.id !== r.id))}>
          <Trash2 />
        </button>
      )}
    </div>
  );

  return (
    <div className="wd-settings">
      <button className="wd-sub wd-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <ChevronRight className={open ? 'open' : ''} /> {t('Koruma: yıkıcı komutlar')}
        {!open && <span className="muted small"> · {t('{n} kural devrede', { n: active })}</span>}
      </button>
      {open && (
        <div className="wd-cfg guard">
          <p className="muted small">
            {t('Ajan bir komutu çalıştırmadan önce buraya bakılır (Claude ve Codex, izinleri atla modunda da). "Uyar" komutu bir kez durdurur ve ajandan emin olmasını ister; aynı komutu tekrar çalıştırırsa geçer. "Yasak" hiç geçirmez. Garanti bir koruma değil: komutu bir script dosyasına yazıp çalıştıran ajanı görmez.')}
          </p>
          {builtins.map(row)}
          {custom.length > 0 && <div className="wd-sub">{t('Senin kuralların')}</div>}
          {custom.map(row)}
          <div className="guard-add">
            <input placeholder={t('Ad (ör. canlı veritabanı)')} value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
            <input
              className="mono"
              placeholder={t('Desen (regex, ör. psql.*prod-db)')}
              value={draft.pattern}
              onChange={(e) => setDraft({ ...draft, pattern: e.target.value })}
            />
            <select value={draft.action} onChange={(e) => setDraft({ ...draft, action: e.target.value as GuardAction })}>
              {ACTIONS.map(([a, label]) => (
                <option key={a} value={a}>
                  {label}
                </option>
              ))}
            </select>
            <button
              disabled={!draft.pattern.trim()}
              onClick={async () => {
                await put(choices(), [...custom, { id: '', label: draft.label || draft.pattern, pattern: draft.pattern, action: draft.action }]);
                setDraft({ label: '', pattern: '', action: 'warn' });
              }}
            >
              <Plus /> {t('Ekle')}
            </button>
          </div>
          {err && <div className="small mesh-err">{err}</div>}
          <div className="wd-sub">{t('Son müdahaleler')}</div>
          {!data.hits.length && <div className="muted small">{t('Henüz bir komut durdurulmadı.')}</div>}
          {data.hits.slice(0, 12).map((h, i) => (
            <div key={i} className={`guard-hit small out-${h.outcome}`}>
              <span className="muted">{timeOf(h.ts)}</span>
              <span>
                {h.project} · {roleName(h.role)} · <b>{OUTCOME[h.outcome]}</b> · {h.rule}
              </span>
              <code>{h.command}</code>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Bekçi > Otomatik push: per project, push the branch once N commits wait, so work does not live on one disk only. */
export function AutoPushSettings() {
  const projects = useStore((s) => s.projects);
  const [open, setOpen] = useState(false);
  const on = projects.filter((p) => p.settings.autoPush?.enabled);
  const save = (p: Project, patch: Partial<Project['settings']['autoPush']>) =>
    api('PATCH', `/projects/${p.id}`, { settings: { ...p.settings, autoPush: { ...p.settings.autoPush, ...patch } } });
  return (
    <div className="wd-settings">
      <button className="wd-sub wd-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <ChevronRight className={open ? 'open' : ''} /> {t('Otomatik push')}
        {!open && <span className="muted small"> · {on.length ? on.map((p) => p.name).join(', ') : t('kapalı')}</span>}
      </button>
      {open && (
        <div className="wd-cfg">
          <p className="muted small">
            {t('Commit\'ler yalnızca bu makinede durursa makineyle birlikte kaybolur. Açtığın projede bekçi, bekleyen commit sayısı eşiğe gelince dalı kendi uzak dalına gönderir. Asla force push yapmaz, pull/merge yapmaz, uzak dalı olmayan dala dokunmaz; sır gibi görünen bir dosya (.env, anahtar…) eklenmişse göndermez ve sana haber verir. Bekçi açıkken çalışır.')}
          </p>
          {!projects.length && <div className="muted small">{t('Proje yok.')}</div>}
          <div className="wd-grid small autopush-grid">
            {projects.map((p) => (
              <div key={p.id} className="autopush-row">
                <label className="wd-switch-row">
                  <span className="sp-switch mini">
                    <input type="checkbox" checked={!!p.settings.autoPush?.enabled} onChange={(e) => void save(p, { enabled: e.target.checked })} />
                    <span className="sp-switch-ui" />
                  </span>
                  {p.name}
                </label>
                <span className="muted">{t('her')}</span>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={p.settings.autoPush?.every ?? 5}
                  onChange={(e) => void save(p, { every: Math.max(1, Number(e.target.value) || 5) })}
                />
                <span className="muted">{t('commit\'te bir')}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
