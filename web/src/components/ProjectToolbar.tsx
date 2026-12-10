import { useRef, useState, type ReactNode } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as Popover from '@radix-ui/react-popover';
import {
  AlarmClock,
  BellRing,
  CalendarClock,
  Eye,
  GitMerge,
  SquareTerminal,
  Check,
  ChevronDown,
  Copy,
  Ellipsis,
  FolderOpen,
  HeartPulse,
  Navigation2,
  Wand2,
  Loader2,
  Mail,
  Pause,
  Power,
  Play,
  ShieldAlert,
  Trash2,
  Zap,
} from 'lucide-react';
import type { Project, ProjectSettings } from '../../../server/types.ts';
import { api } from '../api.ts';
import { useStore } from '../store.ts';
import { SharedBadge, SharedProjectModal } from './SharedProject.tsx';
import { TerminalsModal } from './Terminals.tsx';
import { Tip, useAlert, useConfirm } from './ui.tsx';
import { fmtTime, t, tx } from '../i18n.tsx';

/**
 * A group of related toggles in one pill: icons only, separated, coloured by state. Hovering (or tapping) opens a
 * panel where each setting has its name, a line of explanation and its switch — grouped, not hidden.
 */
// One pill open at a time (state in the toolbar); each pill has its own timer and only ever closes itself.
function Pill({
  name,
  m,
  children,
  panel,
  current,
  setCurrent,
}: {
  name: string;
  m: string;
  children: ReactNode;
  panel: ReactNode;
  current: string | null;
  setCurrent: (v: string | null | ((c: string | null) => string | null)) => void;
}) {
  const open = current === name;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // closing reads the current value: this pill closing must not close the one that just opened
  const setOpen = (v: boolean) => setCurrent((c) => (v ? name : c === name ? null : c));
  const later = (v: boolean, ms: number) => {
    clearTimeout(timer.current);
    // another pill is already open: switch at once
    if (v && current && current !== name) return setCurrent(name);
    timer.current = setTimeout(() => setOpen(v), ms);
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          className={`pill ${open ? 'open' : ''}`}
          aria-label={name}
          data-m={m}
          onPointerEnter={(e) => e.pointerType === 'mouse' && later(true, 140)}
          onPointerLeave={(e) => e.pointerType === 'mouse' && later(false, 260)}
        >
          {children}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="pop pill-pop"
          align="end"
          sideOffset={6}
          onPointerEnter={() => clearTimeout(timer.current)}
          onPointerLeave={(e) => e.pointerType === 'mouse' && later(false, 260)}
          onOpenAutoFocus={(e) => e.preventDefault()}
          // a hover panel neither takes focus nor gives it back on close: handing focus back to the previous pill
          // counted as "focus outside" for the next one and closed it at once
          onCloseAutoFocus={(e) => e.preventDefault()}
          onFocusOutside={(e) => e.preventDefault()}
        >
          <div className="pill-title">{name}</div>
          {panel}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
const Seg = ({ on, tone = '', title, children }: { on: boolean; tone?: string; title: string; children: ReactNode }) => (
  <span className={`pill-seg ${on ? 'on' : ''} ${tone}`} title={title}>
    {children}
  </span>
);
/** A row in a pill panel: icon, name + explanation, control on the right. */
const Row = ({ icon, title, hint, children }: { icon: ReactNode; title: ReactNode; hint: ReactNode; children?: ReactNode }) => (
  <div className="pill-row">
    <span className="pill-row-ic">{icon}</span>
    <span className="pill-row-text">
      <b>{title}</b>
      <span>{hint}</span>
    </span>
    {children && <span className="pill-row-ctl">{children}</span>}
  </div>
);
// a <label>: the checkbox itself is hidden (display: none), so only a label passes the click on to it
const Switch = ({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) => (
  <label className="sp-switch mini">
    <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
    <span className="sp-switch-ui" />
  </label>
);
const hm = (ts: number) => fmtTime(ts, { hour: '2-digit', minute: '2-digit' });

const HEARTBEATS = [0, 5, 10, 15, 30, 60];
const home = (p: string) => p.replace(/^\/Users\/[^/]+/, '~');

/** Browser-style bar: play/pause, the project "address", icon toggles with tooltips, overflow menu. */
export function ProjectToolbar({
  project,
  live,
  hasWork,
  alerts,
  onShowAlerts,
  peek = false,
  onExpandHold,
  onPlan,
  onOpenTriggers,
  onOpenWatchdog,
}: {
  project: Project;
  live: boolean;
  hasWork: boolean;
  alerts: number;
  onShowAlerts: () => void;
  /** The pause overlay is shrunk ("Göz at"): the address bar carries the pause notice. */
  peek?: boolean;
  onExpandHold?: () => void;
  onPlan?: () => void;
  onOpenTriggers?: () => void;
  onOpenWatchdog?: () => void;
}) {
  const s = project.settings;
  const runtime = useStore((st) => st.byId[project.id]?.runtime);
  // Messages the agents left for each other while the project is paused: they wait for "Devam et".
  const held = useStore((st) => Object.values(st.byId[project.id]?.agents ?? {}).reduce((n, a) => n + (a?.queue ?? 0), 0));
  const triggers = useStore((st) => st.byId[project.id]?.triggers ?? []);
  const wd = useStore((st) => st.watchdog);
  const g = useStore((st) => st.global);
  const wdOn = !!g?.settings.watchdog.enabled;
  const wakes = runtime?.autoWakes ?? 0;
  const fuseTone = !s.maxAutoWakes ? 'dim' : wakes >= s.maxAutoWakes * 0.7 ? 'warn' : 'ok';
  const activeTriggers = triggers.filter((x: any) => x.enabled !== false).length;
  const confirm = useConfirm();
  const alert = useAlert();
  const [copied, setCopied] = useState(false);
  const [pill, setPill] = useState<string | null>(null);
  const [sharedOpen, setSharedOpen] = useState(false);
  const [termOpen, setTermOpen] = useState(false);
  const call = (method: string, path: string, body?: unknown) => api(method, path, body).catch((e) => alert(t('İşlem yapılamadı'), e.message));
  const save = (patch: Partial<ProjectSettings>) => call('PATCH', `/projects/${project.id}`, { settings: { ...s, ...patch } });

  const toggleFullAuto = async () => {
    if (!s.fullAuto) {
      const ok = await confirm({
        title: t('Tam otomatik mod açılsın mı?'),
        description: t(
          "Ajanlar izin sormadan komut çalıştırır ve dosya değiştirir; başlangıç diyalogları otomatik onaylanır. Board'da iş varken ikisi de boşta kalırsa yönetici kendiliğinden uyandırılır. Sen yokken board bitene kadar ilerlemesi için.",
        ),
        confirmLabel: t('Tam otomatiği aç'),
        destructive: true,
      });
      if (!ok) return;
    }
    void save({ fullAuto: !s.fullAuto, autopilot: !s.fullAuto ? true : s.autopilot });
  };

  const remove = async () => {
    const ok = await confirm({
      title: t(`"{name}" SelfDrive'dan kaldırılsın mı?`, { name: project.name }),
      description: tx(
        "Ajanlar durdurulur; kanban, mesajlar ve geçmiş SelfDrive'dan silinir. Proje klasörüne (<code>{path}</code>) ve ajanların kendi oturum kayıtlarına dokunulmaz.",
        { path: home(project.path) },
      ),
      confirmLabel: t('Projeyi kaldır'),
      destructive: true,
    });
    if (ok) void call('DELETE', `/projects/${project.id}`);
  };

  return (
    <div className="pbar">
      <Tip
        label={live ? t('Kapat') : project.running || hasWork ? t('Aç') : t('Başlat')}
        hint={live ? t('Ajanları kapatır; oturumlar ve bekleyen mesajlar saklanır (geçici durdurma için yanındaki Duraklat)') : t('İki ajanı kayıtlı oturumlarıyla açar; kendiliğinden tur başlatmaz')}
      >
        <button className={`pbar-btn run ${live ? 'live' : ''}`} onClick={() => call('POST', `/projects/${project.id}/${live ? 'pause' : 'run'}`)}>
          {live ? <Power /> : <Play />}
        </button>
      </Tip>

      {live && (
        <Tip
          label={project.hold ? t('Devam et') : t('Duraklat')}
          hint={
            project.hold
              ? t('Ajanlar kaldıkları yerden sürdürür')
              : t('Ajanlar elindeki işi güvenli bir noktada bitirip durur; kapatılmaz. Devam et ile kaldıkları yerden sürer.')
          }
        >
          <button className={`pbar-btn hold ${project.hold ? 'on' : ''}`} onClick={() => call('POST', `/projects/${project.id}/${project.hold ? 'unhold' : 'hold'}`)}>
            {project.hold ? <Play /> : <Pause />}
          </button>
        </Tip>
      )}

      <div className={`pbar-addr-wrap ${project.hold ? 'held' : ''}`}>
      <Tip label={project.path} hint={copied ? t('Kopyalandı') : t('Tıkla: yolu kopyala')}>
        <button
          className="pbar-address"
          onClick={() => {
            void navigator.clipboard?.writeText(project.path);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          <span className={`pbar-dot ${live ? 'on' : ''}`} />
          <b>{project.name}</b>
          <span className="pbar-path">{home(project.path)}</span>
        </button>
      </Tip>
      {project.hold && (
        // The address bar splits in two while the project is paused: right half = the pause notice.
        <div className={`pbar-hold ${project.hold.state} r-${project.hold.reason ?? 'user'}`}>
          {project.hold.state === 'pausing' ? <Loader2 className="spin" /> : <Pause />}
          <span className="pbar-hold-text">
            {project.hold.reason === 'limit'
              ? t('Limit doldu')
              : project.hold.reason === 'memory'
                ? t('Bellek baskısı')
                : project.hold.state === 'pausing'
                  ? t('Duraklatılıyor…')
                  : t('Duraklatıldı')}
            {project.hold.resumeAt
              ? ` · ${t("{time}'de devam", { time: fmtTime(project.hold.resumeAt, { hour: '2-digit', minute: '2-digit' }) })}`
              : ` · ${t('{n} dk', { n: Math.max(1, Math.round((Date.now() - project.hold.since) / 60000)) })}`}
          </span>
          {held > 0 && project.hold.state === 'paused' && (
            <Tip label={t('{n} mesaj bekliyor', { n: held })} hint={t('Proje duraklatıldığı için ajanların birbirine yazdıkları teslim edilmiyor. Devam edince hepsi teslim edilir.')}>
              <span className="pbar-hold-held">
                <Mail /> {held}
              </span>
            </Tip>
          )}
          <button className="pbar-hold-go" onClick={() => call('POST', `/projects/${project.id}/unhold`)}>
            <Play /> {t('Devam et')}
          </button>
          {peek && onExpandHold && (
            <button className="pbar-hold-more" onClick={onExpandHold} title={t('Duraklatma ekranını büyüt')}>
              {t('Büyüt')}
            </button>
          )}
        </div>
      )}
      </div>

      <SharedBadge project={project} onOpen={() => setSharedOpen(true)} />
      {sharedOpen && <SharedProjectModal project={project} onClose={() => setSharedOpen(false)} />}
      {termOpen && <TerminalsModal machineName={project.name} cwd={project.path} onClose={() => setTermOpen(false)} />}
      <div className="pbar-group">
        {onPlan && (
          <Tip label={t('Projelendir')} hint={t('Sihirbaz: ne yapılacak, teknoloji, belgeler ve kanban; sen onaylayınca iş başlar')}>
            <button data-m={t('Planla')} className={`pbar-btn toggle-btn ${project.planning && project.planning.stage !== 'accepted' ? 'on' : ''}`} onClick={onPlan}>
              <Wand2 />
            </button>
          </Tip>
        )}
        <Pill
          current={pill}
          setCurrent={setPill}
          name={t('Sürüş')}
          m={t('Sürüş')}
          panel={
            <>
              <Row icon={<Navigation2 />} title={t('Otopilot')} hint={t('Ajanlar birbirini kendiliğinden uyandırır; kapalıyken yalnızca sen yönetirsin.')}>
                <Switch on={s.autopilot} onChange={(v) => void save({ autopilot: v })} label={t('Otopilot')} />
              </Row>
              <Row icon={<Zap />} title={t('Tam otomatik')} hint={t('Onaylar kendiliğinden geçilir; board bitene kadar kendi ilerler (gece çalışması).')}>
                <Switch on={s.fullAuto} onChange={() => void toggleFullAuto()} label={t('Tam otomatik')} />
              </Row>
            </>
          }
        >
          <Seg on={s.autopilot} title={s.autopilot ? t('Otopilot açık') : t('Otopilot kapalı')}>
            <Navigation2 />
          </Seg>
          <i className="pill-sep" />
          <Seg on={s.fullAuto} tone="hot" title={s.fullAuto ? t('Tam otomatik açık') : t('Tam otomatik kapalı')}>
            <Zap />
          </Seg>
        </Pill>

        <Pill
          current={pill}
          setCurrent={setPill}
          name={t('Ritim')}
          m={t('Ritim')}
          panel={
            <>
              <Row
                icon={<HeartPulse />}
                title={t('Heartbeat')}
                hint={
                  s.heartbeatMin
                    ? runtime?.nextHeartbeat
                      ? t("Yönetici {n} dk'da bir uyanıp durumu kontrol eder · sıradaki {time}.", { n: s.heartbeatMin, time: hm(runtime.nextHeartbeat) })
                      : t("Yönetici {n} dk'da bir uyanıp durumu kontrol eder.", { n: s.heartbeatMin })
                    : t('Kapalı: yönetici yalnızca biri ona yazınca uyanır.')
                }
              />
              <div className="seg-row pill-indent">
                {[...new Set([...HEARTBEATS, s.heartbeatMin])]
                  .sort((a, b) => a - b)
                  .map((m) => (
                    <button key={m} className={s.heartbeatMin === m ? 'active' : ''} onClick={() => void save({ heartbeatMin: m })}>
                      {m ? t('{n}dk', { n: m }) : t('kapalı')}
                    </button>
                  ))}
              </div>
              <Row icon={<CalendarClock />} title={t('Tetikleyiciler')} hint={activeTriggers ? t('{n} tetikleyici kurulu (zamana ya da olaya bağlı mesajlar).', { n: activeTriggers }) : t('Kurulu tetikleyici yok.')}>
                {onOpenTriggers && (
                  <button className="ghost small-btn" onClick={onOpenTriggers}>
                    {t('Aç')}
                  </button>
                )}
              </Row>
              <Row icon={<AlarmClock />} title={t('Şimdi uyandır')} hint={t('Yönetici bir tur atıp durumu kontrol eder ve işi ilerletir.')}>
                <button className="small-btn" onClick={() => void call('POST', `/projects/${project.id}/agents/manager/wake`)}>
                  {t('Uyandır')}
                </button>
              </Row>
            </>
          }
        >
          <Seg on={!!s.heartbeatMin} title={s.heartbeatMin ? t('Heartbeat {n} dk', { n: s.heartbeatMin }) : t('Heartbeat kapalı')}>
            <HeartPulse />
            {!!s.heartbeatMin && <sub>{s.heartbeatMin}</sub>}
          </Seg>
          <i className="pill-sep" />
          <Seg on={activeTriggers > 0} title={t('{n} tetikleyici', { n: activeTriggers })}>
            <CalendarClock />
            {activeTriggers > 0 && <sub>{activeTriggers}</sub>}
          </Seg>
        </Pill>

        <Pill
          current={pill}
          setCurrent={setPill}
          name={t('Koruma')}
          m={t('Koruma')}
          panel={
            <>
              <Row
                icon={<ShieldAlert />}
                title={t('Sigorta')}
                hint={
                  s.maxAutoWakes
                    ? t('Sen yazmadan art arda en fazla {n} otomatik uyandırma; aşılırsa otopilot durur. Şu an {wakes}.', { n: s.maxAutoWakes, wakes })
                    : t('Sınırsız: otomatik uyandırmalar hiç durdurulmaz.')
                }
              >
                <input
                  className="pill-num"
                  type="number"
                  min={0}
                  max={1000}
                  defaultValue={s.maxAutoWakes}
                  title={t('0 = sınırsız')}
                  onBlur={(e) => void save({ maxAutoWakes: Math.max(0, Number(e.target.value) || 0) })}
                  onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                />
              </Row>
              {!!s.maxAutoWakes && (
                <div className="pill-meter pill-indent">
                  <div className={fuseTone} style={{ width: `${Math.min(100, (wakes / s.maxAutoWakes) * 100)}%` }} />
                </div>
              )}
              <Row
                icon={<Eye />}
                title={t('Bekçi')}
                hint={
                  wdOn
                    ? t('Uzun komutları, belleği ve limitleri izliyor ({mood}). Tüm projeler için.', {
                        mood: wd?.mood === 'alert' ? t('dikkat istiyor') : wd?.mood === 'watch' ? t('bir şeyi izliyor') : t('her şey yolunda'),
                      })
                    : t('Kapalı. Tüm projeler için geçerli.')
                }
              >
                <Switch on={wdOn} onChange={(v) => g && void api('PUT', '/global', { watchdog: { ...g.settings.watchdog, enabled: v } })} label={t('Bekçi')} />
              </Row>
              {onOpenWatchdog && (
                <button className="ghost small-btn pill-indent" onClick={onOpenWatchdog}>
                  {t("Bekçi'nin ayrıntıları…")}
                </button>
              )}
            </>
          }
        >
          <Seg on={!!s.maxAutoWakes} tone={`fuse-${fuseTone}`} title={s.maxAutoWakes ? t('Sigorta {wakes}/{n}', { wakes, n: s.maxAutoWakes }) : t('Sigorta sınırsız')}>
            <ShieldAlert />
          </Seg>
          <i className="pill-sep" />
          <Seg on={wdOn} tone={`mood-${wdOn ? (wd?.mood ?? 'ok') : 'sleep'}`} title={wdOn ? t('Bekçi açık') : t('Bekçi kapalı')}>
            <Eye />
          </Seg>
        </Pill>

        {alerts > 0 && (
          <Tip label={t('{n} ajan seni bekliyor', { n: alerts })} hint={t('Tıkla: uyarıları göster')}>
            <button data-m={t('Uyarı')} className="pbar-btn bell" onClick={onShowAlerts}>
              <BellRing />
              <span className="pbar-badge">{alerts}</span>
            </button>
          </Tip>
        )}

        <DropdownMenu.Root>
          <Tip label={t('Diğer')}>
            <DropdownMenu.Trigger asChild>
              <button data-m={t('Diğer')} className="pbar-btn">
                <Ellipsis />
              </button>
            </DropdownMenu.Trigger>
          </Tip>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className="menu" align="end" sideOffset={6}>
              <DropdownMenu.Item className="menu-item" onSelect={() => call('POST', `/projects/${project.id}/reveal`)}>
                <FolderOpen /> {t("Klasörü Finder'da aç")}
              </DropdownMenu.Item>
              <DropdownMenu.Item className="menu-item" onSelect={() => void navigator.clipboard?.writeText(project.path)}>
                <Copy /> {t('Yolu kopyala')}
              </DropdownMenu.Item>
              <DropdownMenu.Item className="menu-item" onSelect={() => setTermOpen(true)}>
                <SquareTerminal /> {t('Bu projede terminal…')}
              </DropdownMenu.Item>
              <DropdownMenu.Item className="menu-item" onSelect={() => setSharedOpen(true)}>
                <GitMerge /> {t('Ortak proje (başka makineyle)…')}
              </DropdownMenu.Item>

              <DropdownMenu.Separator className="menu-sep" />
              <DropdownMenu.Item className="menu-item danger" onSelect={() => void remove()}>
                <Trash2 /> {t('Projeyi kaldır…')}
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </div>
  );
}
