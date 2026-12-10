import { useAlert, useConfirm } from './ui.tsx';
import { useEffect, useState, type ReactNode } from 'react';
import type { GlobalSettings, Project, Role } from '../../../server/types.ts';
import { api, disconnect, onMessage } from '../api.ts';
import { useStore } from '../store.ts';
import { SectionHead } from './SideSection.tsx';
import { chime, useEffects } from '../flash.tsx';
import { THEMES, useTheme } from '../theme.ts';
import { StateDot, STATE_LABEL } from './bits.tsx';
import { AgentPromptModal, roleName } from './AgentPromptModal.tsx';
import { ServersModal } from './ServersModal.tsx';
import { ReleaseModal } from './ReleaseBanner.tsx';
import { BellRing, Bot, ChevronRight, Palette, Coffee, FileBarChart, Globe, Lock, Pause, Play, Plus, Power, RefreshCw, ScrollText, Send, Server, type LucideIcon } from 'lucide-react';
import { lang, LANGS, setLang, t, tx, type Lang } from '../i18n.tsx';

export function ProjectsView({
  active,
  onSelect,
  onNew,
  collapsed = false,
  onToggle,
}: {
  active: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  collapsed?: boolean;
  onToggle?: () => void;
}) {
  const projects = useStore((s) => s.projects);
  const byId = useStore((s) => s.byId);
  return (
    <div className="side-view">
      <SectionHead title={t('PROJELER')} collapsed={collapsed} onToggle={() => onToggle?.()}>
        <span className="muted small">{projects.length}</span>
        <button className="ghost icon" onClick={onNew} title={t('Proje ekle')}>
          <Plus />
        </button>
      </SectionHead>
      <ul className="tree">
        {projects.map((p) => {
          const st = byId[p.id];
          const live = st && (st.agents.manager.state !== 'stopped' || st.agents.developer.state !== 'stopped');
          const open = st?.tasks.filter((x) => x.status !== 'done').length ?? 0;
          return (
            <li key={p.id} className={p.id === active ? 'sel' : ''} onClick={() => onSelect(p.id)} title={p.path}>
              <div className="tree-row">
                <StateDot state={st?.agents.manager.state ?? 'stopped'} title={t('Yönetici')} />
                <StateDot state={st?.agents.developer.state ?? 'stopped'} title={t('Yazılımcı')} />
                {p.settings.auditor && <StateDot state={st?.agents.auditor.state ?? 'stopped'} title={t('Denetçi')} />}
                <span className="tree-name">{p.name}</span>
                {p.hold && (
                  <span className="hold-tag" title={p.hold.state === 'pausing' ? t('Duraklatılıyor') : t('Duraklatıldı')}>
                    <Pause />
                  </span>
                )}
                {open > 0 && <span className="muted small">{open}</span>}
                {live ? (
                  <button
                    className="ghost mini"
                    title={t('Kapat (oturumlar saklanır)')}
                    onClick={(e) => {
                      e.stopPropagation();
                      void api('POST', `/projects/${p.id}/pause`);
                    }}
                  >
                    <Power />
                  </button>
                ) : (
                  <button
                    className={`ghost mini ${p.running ? 'resume' : ''}`}
                    title={p.running ? t('Kaldığı yerden devam et') : t('Başlat')}
                    onClick={(e) => {
                      e.stopPropagation();
                      void api('POST', `/projects/${p.id}/run`);
                    }}
                  >
                    <Play />
                  </button>
                )}
              </div>
              <div className="tree-sub muted">
                {st ? `${STATE_LABEL[st.agents.manager.state]} · ${STATE_LABEL[st.agents.developer.state]}${p.settings.auditor ? ` · ${STATE_LABEL[st.agents.auditor.state]}` : ''}` : ''}
                {!live && p.running ? ` · ${t('devam edebilir')}` : ''}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function AgentsView({ project }: { project: Project | null }) {
  const [open, setOpen] = useState<Role | null>(null);
  const [servers, setServers] = useState(false);
  const adapters = useStore((s) => s.adapters);
  if (!project) return <div className="side-view muted pad">{t('Proje seçin.')}</div>;
  const s = project.settings;
  const permLabel = (r: Role) => {
    const a = adapters.find((x) => x.id === s.agents[r].adapter);
    const p = a?.permissions.find((x) => x.id === s.agents[r].permission);
    return p?.label ?? s.agents[r].permission;
  };

  return (
    <div className="side-view">
      <div className="side-head">
        <span>{t('AJANLAR · {name}', { name: project.name })}</span>
      </div>
      <div className="side-scroll pad agent-rows">
        {(['manager', 'developer', 'auditor'] as Role[]).map((r) => {
          const a = s.agents[r];
          const own = !!s.promptOverride?.[r]?.trim();
          const extra = !!s.instructions[r]?.trim();
          return (
            <div key={r} className="agent-row">
              <div className="agent-row-main">
                <b>{roleName(r)}</b>
                {r === 'auditor' && !s.auditor && <span className="muted small"> · {t('kapalı')}</span>}
                <div className="muted small">
                  {a.adapter}
                  {a.model ? ` · ${a.model}` : ''} · {permLabel(r)}
                </div>
                {(own || extra) && (
                  <div className="agent-row-tags">
                    {own && <span className="pm-badge own">{t('özel kurallar')}</span>}
                    {extra && <span className="pm-badge">{t('ek talimat')}</span>}
                  </div>
                )}
              </div>
              <button className="small" onClick={() => setOpen(r)}>
                <ScrollText /> {t('Prompt ve araçlar')}
              </button>
            </div>
          );
        })}
        <div className="agent-row">
          <div className="agent-row-main">
            <b>{t('Sunucular')}</b>
            <div className="muted small">
              {s.servers?.length
                ? s.servers.map((x) => `${x.name}${x.env === 'production' ? ' ●' : ''}`).join(', ')
                : t('Kayıtlı sunucu yok')}
            </div>
          </div>
          <button className="small" onClick={() => setServers(true)}>
            <Server /> {t('Düzenle')}
          </button>
        </div>
      </div>
      {open && <AgentPromptModal project={project} role={open} onClose={() => setOpen(null)} />}
      {servers && <ServersModal project={project} onClose={() => setServers(false)} />}
    </div>
  );
}

function PasswordForm() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <form
      className="form"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api('POST', '/auth/password', { current, next });
          setCurrent('');
          setNext('');
          setMsg(t('Parola değişti; diğer tüm oturumlar kapatıldı.'));
        } catch (err: any) {
          setMsg(err.message);
        }
      }}
    >
      <input type="password" autoComplete="current-password" placeholder={t('Mevcut parola')} value={current} onChange={(e) => setCurrent(e.target.value)} />
      <input type="password" autoComplete="new-password" placeholder={t('Yeni parola (en az 8)')} value={next} onChange={(e) => setNext(e.target.value)} />
      <div className="row">
        <button type="submit" disabled={!current || next.length < 8}>
          {t('Parolayı değiştir')}
        </button>
        <button
          type="button"
          className="ghost"
          onClick={async () => {
            await api('POST', '/auth/logout').catch(() => {});
            disconnect();
            location.reload();
          }}
        >
          {t('Çıkış yap')}
        </button>
      </div>
      {msg && <small className="muted">{msg}</small>}
    </form>
  );
}

function EffectsSetting() {
  const [e, set] = useEffects();
  return (
    <div className="field effects">
      <span className="muted small">{t('Bu tarayıcıya özel')}</span>
      <div className="fx-grid">
        <span />
        <b>{t('Parlama')}</b>
        <b>{t('Ses')}</b>
        <span />
        <span>{t('Ajan seni beklediğinde')}</span>
        <input type="checkbox" checked={e.flashAlert} onChange={(x) => set({ flashAlert: x.target.checked })} />
        <input type="checkbox" checked={e.soundAlert} onChange={(x) => set({ soundAlert: x.target.checked })} />
        <button className="ghost mini-btn" onClick={() => chime('alert', e.volume)}>
          {t('Dene')}
        </button>
        <span>{t('Ajan turu başlayınca / bitince')}</span>
        <input type="checkbox" checked={e.flashTurn} onChange={(x) => set({ flashTurn: x.target.checked })} />
        <input type="checkbox" checked={e.soundTurn} onChange={(x) => set({ soundTurn: x.target.checked })} title={t('Ses yalnızca tur bitince çalar')} />
        <button className="ghost mini-btn" onClick={() => chime('turn', e.volume)}>
          {t('Dene')}
        </button>
      </div>
      <label className="fx-volume">
        {t('Ses seviyesi')}
        <input type="range" min={0} max={1} step={0.05} value={e.volume} onChange={(x) => set({ volume: Number(x.target.value) })} />
      </label>
      <small className="muted">{t('Tarayıcılar sesi sayfaya bir kez tıkladıktan sonra çalar. Sekme arka plandayken de çalar.')}</small>
    </div>
  );
}

/** A collapsible settings group: icon, title, a one-line summary when closed; open/closed is remembered. */
function Section({ id, icon: Icon, title, summary, children }: { id: string; icon: LucideIcon; title: string; summary: string; children: ReactNode }) {
  const key = `selfdrive.settings.${id}`;
  // Closed by default: the summaries show the current values; a group stays open once the user opens it.
  const [open, setOpen] = useState(() => localStorage.getItem(key) === 'open');
  const toggle = () => {
    localStorage.setItem(key, open ? 'closed' : 'open');
    setOpen(!open);
  };
  return (
    <section className={`set-section ${open ? 'open' : ''}`}>
      <button className="set-head" onClick={toggle} aria-expanded={open}>
        <ChevronRight className="set-chevron" />
        <Icon className="set-icon" />
        <span className="set-title">{title}</span>
        {!open && <span className="set-summary">{summary}</span>}
      </button>
      {open && <div className="set-body form">{children}</div>}
    </section>
  );
}

function SafeRestart() {
  const confirm = useConfirm();
  const alert = useAlert();
  const busy = useStore((s) => s.update?.phase && s.update.phase !== 'idle');
  const run = async () => {
    const ok = await confirm({
      title: t('Güvenli yeniden başlatma'),
      description: t(
        'Çalışan projeler duraklatılır; ajanlar elindeki adımı güvenli bir noktaya getirir. Sonra SelfDrive yeniden başlar, ajanlar aynı oturumlarla açılır ve kaldıkları yerden devam eder. Senin duraklattığın projeler duraklatılmış kalır.',
      ),
      confirmLabel: t('Başlat'),
    });
    if (!ok) return;
    try {
      await api('POST', '/system/safe-restart', {});
    } catch (e: any) {
      alert(t('Başlatılamadı'), e.message);
    }
  };
  return (
    <>
      <button className="with-icon" disabled={!!busy} onClick={run}>
        <RefreshCw /> {t('Güvenli yeniden başlat')}
      </button>
      <small className="muted">{t('Güncelleme sonrası ya da takılan bir durumda. Ajanlar 15 dakikada güvenli noktaya gelmezse turları kesilir.')}</small>
    </>
  );
}

type TelegramView = {
  configured: boolean;
  enabled: boolean;
  bot: { username: string; name: string } | null;
  owner: { name: string } | null;
  pair: { code: string; expires: number } | null;
  state: 'off' | 'running' | 'error';
  error: string | null;
  taskEvents: boolean;
  webAppUrl: string | null;
};

/** Telegram Mini App: SelfDrive inside Telegram, over this machine's Tailscale HTTPS name. */
function TelegramWebApp({ current, onSaved }: { current: string | null; onSaved: (v: TelegramView) => void }) {
  const [help, setHelp] = useState<{ url: string | null; serving: boolean; command: string } | null>(null);
  const [url, setUrl] = useState(current ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    void api<{ url: string | null; serving: boolean; command: string }>('GET', '/telegram/web-app/help')
      .then((h) => {
        setHelp(h);
        if (!current && h.url) setUrl(h.url);
      })
      .catch(() => {});
  }, []);
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="form">
      <strong>{t('Telegram içinde uygulama')}</strong>
      <small className="muted">
        {t('Botun menü düğmesi SelfDrive\'ı Telegram içinde açar; giriş Telegram hesabınla olur. Adres https olmalı: bu makinenin Tailscale adresi uygundur, telefonda Tailscale açıkken çalışır ve internete açılmaz.')}
      </small>
      {help?.url && !help.serving && (
        <>
          <small className="warn-text">{t('Bu makinede Tailscale HTTPS yayını kapalı.')}</small>
          <button disabled={busy} onClick={() => act(async () => setHelp(await api('POST', '/telegram/web-app/serve')))}>
            {t('Tailscale HTTPS yayınını aç')}
          </button>
          <small className="muted">{t('Ya da bu makinede elle: {cmd}', { cmd: help.command })}</small>
        </>
      )}
      {help?.serving && <small className="muted">{t('Tailscale HTTPS yayını açık: {url}', { url: help.url ?? '' })}</small>}
      <label className="field">
        {t('Uygulama adresi')}
        <input value={url} placeholder="https://…ts.net" onChange={(e) => setUrl(e.target.value)} />
      </label>
      <div className="row">
        <button className="primary small" disabled={busy || !url.trim() || url.trim() === current} onClick={() => act(async () => onSaved(await api('PUT', '/telegram/web-app', { url })))}>
          {t('Kaydet')}
        </button>
        {current && (
          <button className="ghost small" disabled={busy} onClick={() => act(async () => (setUrl(''), onSaved(await api('PUT', '/telegram/web-app', { url: null }))))}>
            {t('Kapat')}
          </button>
        )}
      </div>
      {err && <small className="error">{err}</small>}
    </div>
  );
}

/** This machine's Telegram bot (server/telegram.ts): token, pairing with the user's account, on/off. */
function TelegramSection() {
  const confirm = useConfirm();
  const [v, setV] = useState<TelegramView | null>(null);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const load = () => void api<TelegramView>('GET', '/telegram').then(setV).catch(() => {});
    load();
    return onMessage((m) => m.type === 'telegram' && load());
  }, []);
  // waiting for the /start message: look again every few seconds
  useEffect(() => {
    if (!v?.pair) return;
    const id = setInterval(() => void api<TelegramView>('GET', '/telegram').then(setV).catch(() => {}), 3000);
    return () => clearInterval(id);
  }, [v?.pair?.code]);
  const run = async (fn: () => Promise<TelegramView>) => {
    setBusy(true);
    setErr(null);
    try {
      setV(await fn());
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const summary = !v?.configured
    ? t('kapalı')
    : !v.enabled
      ? t('durum::Kapalı')
      : v.state === 'error'
        ? t('hata')
        : v.owner
          ? `@${v.bot?.username ?? ''}`
          : t('eşleşme bekliyor');
  const link = v?.pair && v.bot ? `https://t.me/${v.bot.username}?start=${v.pair.code}` : null;
  return (
    <Section id="telegram" icon={Send} title={t('Telegram')} summary={summary}>
      {!v ? (
        <small className="muted">{t('Yükleniyor…')}</small>
      ) : !v.configured ? (
        <>
          <small className="muted">
            {t("Uzaktayken projelerin yöneticileriyle Telegram'dan konuş: görevleri ve durumu gör, yöneticiye yaz, sorularını cevapla. Telegram'da @BotFather ile yeni bir bot oluştur (/newbot) ve verdiği token'ı buraya yapıştır. Her makinenin ayrı botu olmalı.")}
          </small>
          <label className="field">
            {t('Bot token')}
            <input type="password" autoComplete="off" value={token} placeholder="123456:ABC…" onChange={(e) => setToken(e.target.value)} />
          </label>
          <button className="primary" disabled={busy || !token.trim()} onClick={() => run(() => api('PUT', '/telegram/token', { token }).finally(() => setToken('')))}>
            {t('Botu bağla')}
          </button>
        </>
      ) : (
        <>
          <div className={`chip ${v.state === 'running' && v.owner ? 'ok' : v.state === 'error' ? 'warn-chip' : ''}`}>
            @{v.bot?.username} · {v.state === 'running' ? (v.owner ? t('{name} ile eşleşti', { name: v.owner.name }) : t('eşleşme bekliyor')) : v.state === 'error' ? t('hata') : t('durum::Kapalı')}
          </div>
          {v.error && <small className="error">{v.error}</small>}
          {!v.owner &&
            (v.pair && link ? (
              <>
                <small className="muted">{t("Telefonundan bu bağlantıyı aç ve Başlat'a bas (15 dakika geçerli):")}</small>
                <a href={link} target="_blank" rel="noreferrer">
                  {link}
                </a>
                <small className="muted">{t('Ya da bota şunu yaz: {cmd}', { cmd: `/start ${v.pair.code}` })}</small>
              </>
            ) : (
              <button className="primary" disabled={busy} onClick={() => run(() => api('POST', '/telegram/pair'))}>
                {t('Telegram hesabımı eşleştir')}
              </button>
            ))}
          <label className="check">
            <input type="checkbox" checked={v.enabled} disabled={busy} onChange={(e) => run(() => api('PUT', '/telegram/enabled', { enabled: e.target.checked }))} />
            {t('Telegram bağlantısı açık')}
          </label>
          <label className="check">
            <input type="checkbox" checked={v.taskEvents} disabled={busy} onChange={(e) => run(() => api('PUT', '/telegram/task-events', { enabled: e.target.checked }))} />
            {t('Görev hareketlerini bildir (tamamlandı, incelendi, onaylandı)')}
          </label>
          {v.owner && <TelegramWebApp current={v.webAppUrl} onSaved={setV} />}
          <small className="muted">{t('Komutlar: /projeler, /durum, /gorevler, /gorev, /sorular, /duraklat, /devam. Proje seçince yazdıkların o projenin yöneticisine gider.')}</small>
          <div className="row">
            {v.owner && (
              <button
                className="ghost small"
                disabled={busy}
                onClick={async () =>
                  (await confirm({ title: t('Eşleşmeyi kaldır'), description: t('Bot bu Telegram hesabına artık cevap vermez; yeniden eşleştirmen gerekir.'), confirmLabel: t('Kaldır') })) &&
                  run(() => api('DELETE', '/telegram/owner'))
                }
              >
                {t('Eşleşmeyi kaldır')}
              </button>
            )}
            <button
              className="ghost small danger"
              disabled={busy}
              onClick={async () =>
                (await confirm({ title: t('Botu kaldır'), description: t('Token ve eşleşme bu makineden silinir. Botun kendisi Telegram\'da kalır; istersen @BotFather ile silebilirsin.'), confirmLabel: t('Kaldır'), destructive: true })) &&
                run(() => api('DELETE', '/telegram'))
              }
            >
              {t('Botu kaldır')}
            </button>
          </div>
        </>
      )}
      {err && <small className="error">{err}</small>}
    </Section>
  );
}

const CAFF_LABEL = { off: t('kapalı'), running: t('proje çalışırken'), always: t('her zaman') };

export function SettingsView() {
  const global = useStore((s) => s.global);
  const [fx] = useEffects();
  const look = useTheme();
  const [releaseOpen, setReleaseOpen] = useState(false);
  if (!global) return <div className="side-view muted pad">{t('Yükleniyor…')}</div>;
  const s = global.settings;
  const save = (patch: Partial<GlobalSettings>) => api('PUT', '/global', patch);
  const fxSummary =
    [fx.flashAlert || fx.flashTurn ? t('parlama') : '', fx.soundAlert || fx.soundTurn ? t('ses') : ''].filter(Boolean).join(' + ') || t('kapalı');
  const agentLang = s.language ?? 'Turkish';
  return (
    <div className="side-view">
      <div className="side-head">
        <span>{t('GENEL AYARLAR')}</span>
      </div>
      <div className="set-list">
        <Section id="look" icon={Palette} title={t('Görünüm')} summary={`${THEMES.find((th) => th.id === look.theme)?.name ?? t('Koyu')} · ${look.fs === '13' ? t('normal') : look.fs + 'px'}`}>
          <label className="field">
            {t('Arayüz dili')}
            <select value={lang} onChange={(e) => void setLang(e.target.value as Lang)}>
              {LANGS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <div className="theme-grid">
            {THEMES.map((th) => (
              <button key={th.id} className={`theme-card ${look.theme === th.id ? 'on' : ''}`} onClick={() => look.setTheme(th.id)} title={th.hint}>
                <span className="theme-sw">
                  {th.swatch.map((c, i) => (
                    <i key={i} style={{ background: c }} />
                  ))}
                </span>
                <span>{th.name}</span>
              </button>
            ))}
          </div>
          <label className="field">
            {t('Arayüz boyutu')}
            <select value={look.fs} onChange={(e) => look.setFs(e.target.value)}>
              <option value="12">{t('Küçük')}</option>
              <option value="13">{t('Normal')}</option>
              <option value="14">{t('Büyük')}</option>
              <option value="15">{t('Daha büyük')}</option>
            </select>
          </label>
          <small className="muted">{t('Bu tarayıcıya özel. Sıcak/sepya tema mavi ışığı azaltır; gece ve uzun oturumlar için.')}</small>
        </Section>

        <Section id="agents" icon={Bot} title={t('Ajanlar')} summary={LANGS.find((l) => l.agent === agentLang)?.name ?? agentLang}>
          <label className="field">
            {t('Ajanların dili')}
            <select value={agentLang} onChange={(e) => save({ language: e.target.value })}>
              {!LANGS.some((l) => l.agent === agentLang) && <option value={agentLang}>{agentLang}</option>}
              {LANGS.map((l) => (
                <option key={l.id} value={l.agent}>
                  {l.name}
                </option>
              ))}
            </select>
            <small className="muted">{t('Sohbet, denetçi kararları, yorumlar ve raporlar bu dilde yazılır (kod İngilizce kalır). Ajanlar bir sonraki başlangıçta okur.')}</small>
          </label>
        </Section>

        <Section id="alerts" icon={BellRing} title={t('Bildirimler ve efektler')} summary={fxSummary}>
          <EffectsSetting />
          {'Notification' in window && Notification.permission !== 'granted' ? (
            <button onClick={() => Notification.requestPermission()}>{t('Ajan seni beklediğinde masaüstü bildirimi gönder')}</button>
          ) : (
            <small className="muted">{t('Tarayıcı bildirimleri açık. Menü çubuğu uygulaması da uyarıları macOS bildirimi olarak gösterir.')}</small>
          )}
        </Section>

        <Section id="report" icon={FileBarChart} title={t('Sabah raporu')} summary={s.report.enabled ? t('her gün {time}', { time: s.report.time }) : t('kapalı')}>
          <label className="check">
            <input type="checkbox" checked={s.report.enabled} onChange={(e) => save({ report: { ...s.report, enabled: e.target.checked } })} />
            {t('Her gün özet rapor hazırla (o gün hareket olan projeler için)')}
          </label>
          <label className="field">
            {t('Saat')}
            <input type="time" value={s.report.time} onChange={(e) => e.target.value && save({ report: { ...s.report, time: e.target.value } })} />
          </label>
          <small className="muted">{t('Rapor hazır olunca projede bir bant ve bildirim çıkar. İstediğin aralık için GEÇMİŞ sekmesindeki Rapor düğmesini kullan.')}</small>
        </Section>

        <TelegramSection />

        <Section id="power" icon={Coffee} title={t('Güç ve uyku')} summary={`${CAFF_LABEL[s.caffeinate]}${global.caffeinated ? ` · ${t('uyanık')}` : ''}`}>
          <label className="field">
            {t('Uykuyu engelle (macOS caffeinate)')}
            <select value={s.caffeinate} onChange={(e) => save({ caffeinate: e.target.value as GlobalSettings['caffeinate'] })}>
              <option value="off">{t('Kapalı')}</option>
              <option value="running">{t('Bir proje çalışırken')}</option>
              <option value="always">{t('SelfDrive açık olduğu sürece')}</option>
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={s.caffeinateDisplay} onChange={(e) => save({ caffeinateDisplay: e.target.checked })} />
            {t('Ekranı da açık tut')}
          </label>
          <div className={`chip with-icon ${global.caffeinated ? 'ok' : ''}`}>
            {global.caffeinated ? (
              <>
                <Coffee /> {t('Mac uyanık tutuluyor')}
              </>
            ) : (
              t('Uyku engeli şu an kapalı')
            )}
          </div>
          <small className="muted">
            {t("Kapak kapalıyken macOS yine uyuyabilir; gece çalışması için Mac'i prize takılı ve kapağı açık bırakın (ya da harici ekranla kapalı kapak modu).")}
          </small>
        </Section>

        <Section id="startup" icon={Power} title={t('Başlangıç')} summary={s.autoResume ? t('otomatik devam') : t('elle başlat')}>
          <label className="check">
            <input type="checkbox" checked={s.autoResume} onChange={(e) => save({ autoResume: e.target.checked })} />
            {t('SelfDrive açılınca çalışan projelere otomatik devam et')}
          </label>
          <small className="muted">{t('Kapalıysa SelfDrive açıldığında ajanlar kapalı gelir; projede Aç ile kaldıkları yerden başlarlar.')}</small>
        </Section>

        <Section id="browser" icon={Globe} title={t('Ajan tarayıcısı')} summary={s.agentBrowser !== false ? t('durum::Açık') : t('durum::Kapalı')}>
          <label className="check">
            <input type="checkbox" checked={s.agentBrowser !== false} onChange={(e) => save({ agentBrowser: e.target.checked })} />
            {t('Ajanlara kendi görünmez tarayıcılarını ver (Playwright)')}
          </label>
          <small className="muted">
            {t('Arayüz kontrollerini senin tarayıcına ve ekranına dokunmadan, ayrı ve geçici bir profille yaparlar. İlk kullanımda Chromium bir kez indirilir. Linux sunucuda bir kez root olarak: npx playwright install-deps chromium. Değişiklik ajanlar yeniden başlayınca geçerli olur.')}
          </small>
        </Section>

        <Section id="system" icon={RefreshCw} title={t('Sistem')} summary={t('güvenli güncelleme')}>
          <label className="check">
            <input type="checkbox" checked={s.updateCheck !== false} onChange={(e) => save({ updateCheck: e.target.checked })} />
            {t('Yeni SelfDrive sürümlerini kontrol et (6 saatte bir, GitHub)')}
          </label>
          <small className="muted">{t('Yeni sürüm çıkınca en üstte bir şerit görünür; güncelleme her zaman senin onayınla yapılır.')}</small>
          <button className="ghost small" onClick={() => setReleaseOpen(true)}>
            {t('Güncellemeler')}
          </button>
          {releaseOpen && <ReleaseModal onClose={() => setReleaseOpen(false)} />}
          <SafeRestart />
        </Section>

        <Section id="security" icon={Lock} title={t('Güvenlik')} summary={t('parola')}>
          <PasswordForm />
          <small className="muted">
            {tx('Parolayı unutursan bu bilgisayarda <code>{cmd}</code> çalıştır; ardından {host} üzerinden yenisini belirlersin.', {
              cmd: 'node scripts/reset-password.mjs',
              host: '127.0.0.1',
            })}
          </small>
        </Section>
      </div>
    </div>
  );
}
