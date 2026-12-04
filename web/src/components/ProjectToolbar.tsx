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
const Switch = ({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) => (
  <span className="sp-switch mini">
    <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
    <span className="sp-switch-ui" />
  </span>
);
const hm = (t: number) => new Date(t).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });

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
  const triggers = useStore((st) => st.byId[project.id]?.triggers ?? []);
  const wd = useStore((st) => st.watchdog);
  const g = useStore((st) => st.global);
  const wdOn = !!g?.settings.watchdog.enabled;
  const wakes = runtime?.autoWakes ?? 0;
  const fuseTone = !s.maxAutoWakes ? 'dim' : wakes >= s.maxAutoWakes * 0.7 ? 'warn' : 'ok';
  const activeTriggers = triggers.filter((t: any) => t.enabled !== false).length;
  const confirm = useConfirm();
  const alert = useAlert();
  const [copied, setCopied] = useState(false);
  const [pill, setPill] = useState<string | null>(null);
  const [sharedOpen, setSharedOpen] = useState(false);
  const [termOpen, setTermOpen] = useState(false);
  const call = (method: string, path: string, body?: unknown) => api(method, path, body).catch((e) => alert('İşlem yapılamadı', e.message));
  const save = (patch: Partial<ProjectSettings>) => call('PATCH', `/projects/${project.id}`, { settings: { ...s, ...patch } });

  const toggleFullAuto = async () => {
    if (!s.fullAuto) {
      const ok = await confirm({
        title: 'Tam otomatik mod açılsın mı?',
        description: (
          <>
            Ajanlar izin sormadan komut çalıştırır ve dosya değiştirir; başlangıç diyalogları otomatik onaylanır. Board'da iş varken ikisi de boşta kalırsa
            yönetici kendiliğinden uyandırılır. Sen yokken board bitene kadar ilerlemesi için.
          </>
        ),
        confirmLabel: 'Tam otomatiği aç',
        destructive: true,
      });
      if (!ok) return;
    }
    void save({ fullAuto: !s.fullAuto, autopilot: !s.fullAuto ? true : s.autopilot });
  };

  const remove = async () => {
    const ok = await confirm({
      title: `"${project.name}" SelfDrive'dan kaldırılsın mı?`,
      description: (
        <>
          Ajanlar durdurulur; kanban, mesajlar ve geçmiş SelfDrive'dan silinir. Proje klasörüne (<code>{home(project.path)}</code>) ve ajanların kendi
          oturum kayıtlarına dokunulmaz.
        </>
      ),
      confirmLabel: 'Projeyi kaldır',
      destructive: true,
    });
    if (ok) void call('DELETE', `/projects/${project.id}`);
  };

  return (
    <div className="pbar">
      <Tip
        label={live ? 'Kapat' : project.running || hasWork ? 'Aç' : 'Başlat'}
        hint={live ? 'Ajanları kapatır; oturumlar ve bekleyen mesajlar saklanır (geçici durdurma için yanındaki Duraklat)' : 'İki ajanı kayıtlı oturumlarıyla açar; kendiliğinden tur başlatmaz'}
      >
        <button className={`pbar-btn run ${live ? 'live' : ''}`} onClick={() => call('POST', `/projects/${project.id}/${live ? 'pause' : 'run'}`)}>
          {live ? <Power /> : <Play />}
        </button>
      </Tip>

      {live && (
        <Tip
          label={project.hold ? 'Devam et' : 'Duraklat'}
          hint={
            project.hold
              ? 'Ajanlar kaldıkları yerden sürdürür'
              : 'Ajanlar elindeki işi güvenli bir noktada bitirip durur; kapatılmaz. Devam et ile kaldıkları yerden sürer.'
          }
        >
          <button className={`pbar-btn hold ${project.hold ? 'on' : ''}`} onClick={() => call('POST', `/projects/${project.id}/${project.hold ? 'unhold' : 'hold'}`)}>
            {project.hold ? <Play /> : <Pause />}
          </button>
        </Tip>
      )}

      <div className={`pbar-addr-wrap ${project.hold ? 'held' : ''}`}>
      <Tip label={project.path} hint={copied ? 'Kopyalandı' : 'Tıkla: yolu kopyala'}>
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
              ? 'Limit doldu'
              : project.hold.reason === 'memory'
                ? 'Bellek baskısı'
                : project.hold.state === 'pausing'
                  ? 'Duraklatılıyor…'
                  : 'Duraklatıldı'}
            {project.hold.resumeAt
              ? ` · ${new Date(project.hold.resumeAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}'de devam`
              : ` · ${Math.max(1, Math.round((Date.now() - project.hold.since) / 60000))} dk`}
          </span>
          <button className="pbar-hold-go" onClick={() => call('POST', `/projects/${project.id}/unhold`)}>
            <Play /> Devam et
          </button>
          {peek && onExpandHold && (
            <button className="pbar-hold-more" onClick={onExpandHold} title="Duraklatma ekranını büyüt">
              Büyüt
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
          <Tip label="Projelendir" hint="Sihirbaz: ne yapılacak, teknoloji, belgeler ve kanban; sen onaylayınca iş başlar">
            <button data-m="Planla" className={`pbar-btn toggle-btn ${project.planning && project.planning.stage !== 'accepted' ? 'on' : ''}`} onClick={onPlan}>
              <Wand2 />
            </button>
          </Tip>
        )}
        <Pill
          current={pill}
          setCurrent={setPill}
          name="Sürüş"
          m="Sürüş"
          panel={
            <>
              <Row icon={<Navigation2 />} title="Otopilot" hint="Ajanlar birbirini kendiliğinden uyandırır; kapalıyken yalnızca sen yönetirsin.">
                <Switch on={s.autopilot} onChange={(v) => void save({ autopilot: v })} label="Otopilot" />
              </Row>
              <Row icon={<Zap />} title="Tam otomatik" hint="Onaylar kendiliğinden geçilir; board bitene kadar kendi ilerler (gece çalışması).">
                <Switch on={s.fullAuto} onChange={() => void toggleFullAuto()} label="Tam otomatik" />
              </Row>
            </>
          }
        >
          <Seg on={s.autopilot} title={`Otopilot ${s.autopilot ? 'açık' : 'kapalı'}`}>
            <Navigation2 />
          </Seg>
          <i className="pill-sep" />
          <Seg on={s.fullAuto} tone="hot" title={`Tam otomatik ${s.fullAuto ? 'açık' : 'kapalı'}`}>
            <Zap />
          </Seg>
        </Pill>

        <Pill
          current={pill}
          setCurrent={setPill}
          name="Ritim"
          m="Ritim"
          panel={
            <>
              <Row
                icon={<HeartPulse />}
                title="Heartbeat"
                hint={
                  s.heartbeatMin
                    ? `Yönetici ${s.heartbeatMin} dk'da bir uyanıp durumu kontrol eder${runtime?.nextHeartbeat ? ` · sıradaki ${hm(runtime.nextHeartbeat)}` : ''}.`
                    : 'Kapalı: yönetici yalnızca biri ona yazınca uyanır.'
                }
              />
              <div className="seg-row pill-indent">
                {[...new Set([...HEARTBEATS, s.heartbeatMin])]
                  .sort((a, b) => a - b)
                  .map((m) => (
                    <button key={m} className={s.heartbeatMin === m ? 'active' : ''} onClick={() => void save({ heartbeatMin: m })}>
                      {m ? `${m}dk` : 'kapalı'}
                    </button>
                  ))}
              </div>
              <Row icon={<CalendarClock />} title="Tetikleyiciler" hint={activeTriggers ? `${activeTriggers} tetikleyici kurulu (zamana ya da olaya bağlı mesajlar).` : 'Kurulu tetikleyici yok.'}>
                {onOpenTriggers && (
                  <button className="ghost small-btn" onClick={onOpenTriggers}>
                    Aç
                  </button>
                )}
              </Row>
              <Row icon={<AlarmClock />} title="Şimdi uyandır" hint="Yönetici bir tur atıp durumu kontrol eder ve işi ilerletir.">
                <button className="small-btn" onClick={() => void call('POST', `/projects/${project.id}/agents/manager/wake`)}>
                  Uyandır
                </button>
              </Row>
            </>
          }
        >
          <Seg on={!!s.heartbeatMin} title={s.heartbeatMin ? `Heartbeat ${s.heartbeatMin} dk` : 'Heartbeat kapalı'}>
            <HeartPulse />
            {!!s.heartbeatMin && <sub>{s.heartbeatMin}</sub>}
          </Seg>
          <i className="pill-sep" />
          <Seg on={activeTriggers > 0} title={`${activeTriggers} tetikleyici`}>
            <CalendarClock />
            {activeTriggers > 0 && <sub>{activeTriggers}</sub>}
          </Seg>
        </Pill>

        <Pill
          current={pill}
          setCurrent={setPill}
          name="Koruma"
          m="Koruma"
          panel={
            <>
              <Row
                icon={<ShieldAlert />}
                title="Sigorta"
                hint={
                  s.maxAutoWakes
                    ? `Sen yazmadan art arda en fazla ${s.maxAutoWakes} otomatik uyandırma; aşılırsa otopilot durur. Şu an ${wakes}.`
                    : 'Sınırsız: otomatik uyandırmalar hiç durdurulmaz.'
                }
              >
                <input
                  className="pill-num"
                  type="number"
                  min={0}
                  max={1000}
                  defaultValue={s.maxAutoWakes}
                  title="0 = sınırsız"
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
                title="Bekçi"
                hint={wdOn ? `Uzun komutları, belleği ve limitleri izliyor (${wd?.mood === 'alert' ? 'dikkat istiyor' : wd?.mood === 'watch' ? 'bir şeyi izliyor' : 'her şey yolunda'}). Tüm projeler için.` : 'Kapalı. Tüm projeler için geçerli.'}
              >
                <Switch on={wdOn} onChange={(v) => g && void api('PUT', '/global', { watchdog: { ...g.settings.watchdog, enabled: v } })} label="Bekçi" />
              </Row>
              {onOpenWatchdog && (
                <button className="ghost small-btn pill-indent" onClick={onOpenWatchdog}>
                  Bekçi'nin ayrıntıları…
                </button>
              )}
            </>
          }
        >
          <Seg on={!!s.maxAutoWakes} tone={`fuse-${fuseTone}`} title={s.maxAutoWakes ? `Sigorta ${wakes}/${s.maxAutoWakes}` : 'Sigorta sınırsız'}>
            <ShieldAlert />
          </Seg>
          <i className="pill-sep" />
          <Seg on={wdOn} tone={`mood-${wdOn ? (wd?.mood ?? 'ok') : 'sleep'}`} title={`Bekçi ${wdOn ? 'açık' : 'kapalı'}`}>
            <Eye />
          </Seg>
        </Pill>

        {alerts > 0 && (
          <Tip label={`${alerts} ajan seni bekliyor`} hint="Tıkla: uyarıları göster">
            <button data-m="Uyarı" className="pbar-btn bell" onClick={onShowAlerts}>
              <BellRing />
              <span className="pbar-badge">{alerts}</span>
            </button>
          </Tip>
        )}

        <DropdownMenu.Root>
          <Tip label="Diğer">
            <DropdownMenu.Trigger asChild>
              <button data-m="Diğer" className="pbar-btn">
                <Ellipsis />
              </button>
            </DropdownMenu.Trigger>
          </Tip>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className="menu" align="end" sideOffset={6}>
              <DropdownMenu.Item className="menu-item" onSelect={() => call('POST', `/projects/${project.id}/reveal`)}>
                <FolderOpen /> Klasörü Finder'da aç
              </DropdownMenu.Item>
              <DropdownMenu.Item className="menu-item" onSelect={() => void navigator.clipboard?.writeText(project.path)}>
                <Copy /> Yolu kopyala
              </DropdownMenu.Item>
              <DropdownMenu.Item className="menu-item" onSelect={() => setTermOpen(true)}>
                <SquareTerminal /> Bu projede terminal…
              </DropdownMenu.Item>
              <DropdownMenu.Item className="menu-item" onSelect={() => setSharedOpen(true)}>
                <GitMerge /> Ortak proje (başka makineyle)…
              </DropdownMenu.Item>

              <DropdownMenu.Separator className="menu-sep" />
              <DropdownMenu.Item className="menu-item danger" onSelect={() => void remove()}>
                <Trash2 /> Projeyi kaldır…
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </div>
  );
}
