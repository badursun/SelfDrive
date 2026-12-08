import { useAlert, useConfirm } from './ui.tsx';
import { useEffect, useState, type ReactNode } from 'react';
import type { AgentBrief, GlobalSettings, Project, Role } from '../../../server/types.ts';
import { api, disconnect } from '../api.ts';
import { useStore } from '../store.ts';
import { SectionHead } from './SideSection.tsx';
import { chime, useEffects } from '../flash.tsx';
import { THEMES, useTheme } from '../theme.ts';
import { StateDot, STATE_LABEL } from './bits.tsx';
import { BellRing, Bot, ChevronRight, Palette, Coffee, FileBarChart, Globe, Lock, Pause, Play, Plus, Power, RefreshCw, type LucideIcon } from 'lucide-react';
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
  const [role, setRole] = useState<Role>('manager');
  const [brief, setBrief] = useState<AgentBrief | null>(null);
  const [tab, setTab] = useState<'prompt' | 'tools' | 'skill'>('tools');
  const [extra, setExtra] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!project) return;
    setExtra(project.settings.instructions[role] ?? '');
    setSaved(false);
    void api<AgentBrief>('GET', `/projects/${project.id}/agents/${role}/brief`).then(setBrief).catch(() => setBrief(null));
  }, [project?.id, role, project?.settings.instructions[role], project?.settings.fullAuto]);

  if (!project) return <div className="side-view muted pad">{t('Proje seçin.')}</div>;

  const save = async () => {
    await api('PATCH', `/projects/${project.id}`, {
      settings: { ...project.settings, instructions: { ...project.settings.instructions, [role]: extra } },
    });
    setSaved(true);
  };

  return (
    <div className="side-view">
      <div className="side-head">
        <span>{t('AJANLAR · {name}', { name: project.name })}</span>
      </div>
      <div className="seg">
        <button className={role === 'manager' ? 'active' : ''} onClick={() => setRole('manager')}>
          {t('Yönetici')}
        </button>
        <button className={role === 'developer' ? 'active' : ''} onClick={() => setRole('developer')}>
          {t('Yazılımcı')}
        </button>
        <button className={role === 'auditor' ? 'active' : ''} onClick={() => setRole('auditor')}>
          {t('Denetçi')}
        </button>
      </div>
      <div className="pad">
        <label className="field">
          {t('Ek talimatlar (sistem promptundaki varsayılan kuralların önüne geçer)')}
          <textarea rows={5} value={extra} onChange={(e) => setExtra(e.target.value)} placeholder={t('ör. Testleri her zaman pnpm test ile çalıştır.')} />
        </label>
        <div className="row">
          <button className="primary" onClick={save} disabled={extra === (project.settings.instructions[role] ?? '')}>
            {t('Kaydet')}
          </button>
          {saved && <span className="muted small">{t('Kaydedildi; ajan boştaysa aynı oturumla yeniden başlatıldı.')}</span>}
        </div>
      </div>
      <div className="seg">
        <button className={tab === 'tools' ? 'active' : ''} onClick={() => setTab('tools')}>
          {t('MCP araçları')} {brief ? `(${brief.tools.length})` : ''}
        </button>
        <button className={tab === 'prompt' ? 'active' : ''} onClick={() => setTab('prompt')}>
          {t('Sistem promptu')}
        </button>
        <button className={tab === 'skill' ? 'active' : ''} onClick={() => setTab('skill')}>
          {t('Skill')}
        </button>
      </div>
      <div className="side-scroll pad">
        {!brief && <div className="muted">{t('Yükleniyor…')}</div>}
        {brief && tab === 'tools' && (
          <>
            <div className="muted small">
              {tx('MCP sunucusu <code>{server}</code> · {url}. Ajanın kendi MCP sunucuları da açık kalır.', { server: 'selfdrive', url: brief.mcpUrl })}
            </div>
            <ul className="tool-list">
              {brief.tools.map((tool) => (
                <li key={tool.name}>
                  <code>{tool.name}</code>
                  <div className="muted small">{tool.description}</div>
                </li>
              ))}
            </ul>
          </>
        )}
        {brief && tab === 'prompt' && <pre className="brief">{brief.systemPrompt}</pre>}
        {brief && tab === 'skill' && (
          <>
            <div className="muted small">
              {tx(
                "<code>{path}</code> — Claude'a plugin olarak (<code>{plugin}</code>), Codex'e ilk turda skill girdisi olarak, ACP ajanlarına ilk mesajla verilir.",
                { path: brief.skillPath, plugin: 'selfdrive:selfdrive' },
              )}
            </div>
            <pre className="brief">{brief.skill}</pre>
          </>
        )}
      </div>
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

const CAFF_LABEL = { off: t('kapalı'), running: t('proje çalışırken'), always: t('her zaman') };

export function SettingsView() {
  const global = useStore((s) => s.global);
  const [fx] = useEffects();
  const look = useTheme();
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
