import { MachineSwitcher, RemoteDown } from './components/Machines.tsx';
import { InboxBell } from './components/Inbox.tsx';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Group, Panel, Separator, useDefaultLayout, useGroupRef, usePanelRef } from 'react-resizable-panels';
import { machine, onConnection } from './api.ts';
import { loadAdapters, useServerSync, useStore } from './store.ts';
import { NewProjectDialog } from './components/NewProjectDialog.tsx';
import { ProjectView } from './components/ProjectView.tsx';
import { StatusBar } from './components/StatusBar.tsx';
import { SystemMonitor } from './components/SystemMonitor.tsx';
import { UsageBars } from './components/UsageBars.tsx';
import { UserAsks } from './components/UserAsks.tsx';
import { useNarrow } from './narrow.ts';
import { t } from './i18n.tsx';

/** Height of a folded sidebar section: just its header. */
const HEAD = 28;
import { ScreenFlash } from './flash.tsx';
import { UpdateOverlay } from './components/UpdateOverlay.tsx';
import { ReleaseBanner } from './components/ReleaseBanner.tsx';
import { HelpBook, HelpIcon } from './components/HelpBook.tsx';
import logo from './assets/selfdrive-vertical-logo.png';
import { AgentsView, ProjectsView, SettingsView } from './components/Sidebar.tsx';
import { StateDot } from './components/bits.tsx';
import { Bot, FolderKanban, Info, Plus, Settings, Zap, type LucideIcon } from 'lucide-react';
// Retro mode (About box and the 1998 desktop) lives in ./retro and loads only when opened.
const AboutDialog = lazy(() => import('./retro/index.ts').then((m) => ({ default: m.AboutDialog })));
const RetroDesktop = lazy(() => import('./retro/index.ts').then((m) => ({ default: m.Desktop })));

const ACTIVE_KEY = 'selfdrive.active';
type SideView = 'projects' | 'agents' | 'settings';

const ACTIVITIES: { id: SideView; icon: LucideIcon; label: string }[] = [
  { id: 'projects', icon: FolderKanban, label: t('Projeler') },
  { id: 'agents', icon: Bot, label: t('Ajanlar: sistem promptu, skill, MCP araçları') },
  { id: 'settings', icon: Settings, label: t('Genel ayarlar') },
];

export function App() {
  useServerSync();
  const projects = useStore((s) => s.projects);
  const byId = useStore((s) => s.byId);
  // "?project=<id>" (from the menu bar app or a notification) picks the project, then leaves the address bar clean.
  const [active, setActive] = useState<string | null>(() => {
    const q = new URLSearchParams(location.search).get('project');
    if (q) history.replaceState(null, '', location.pathname);
    return q || localStorage.getItem(ACTIVE_KEY);
  });
  const [creating, setCreating] = useState(false);
  const [online, setOnline] = useState(false);
  const [side, setSide] = useState<SideView>('projects');
  const sidePanel = usePanelRef();
  const layout = useDefaultLayout({ id: 'selfdrive-shell', storage: localStorage });
  const [help, setHelp] = useState(() => !localStorage.getItem('selfdrive.helpSeen'));
  const [about, setAbout] = useState(false);
  const [retro, setRetro] = useState(false);
  const sideLayout = useDefaultLayout({ id: 'selfdrive-side-v3', storage: localStorage });
  // Sidebar sections (Projeler / Onayını bekleyenler / Kullanım / Sistem): each folds down to its header; sizes are remembered by the layout.
  const secRefs = { projects: usePanelRef(), asks: usePanelRef(), usage: usePanelRef(), system: usePanelRef() };
  const [folded, setFolded] = useState({ projects: false, asks: false, usage: false, system: false });
  const secResize = (k: keyof typeof folded) => (size: { inPixels: number }) =>
    setFolded((f) => (f[k] === size.inPixels <= HEAD + 1 ? f : { ...f, [k]: size.inPixels <= HEAD + 1 }));
  const secEls = { projects: useRef<HTMLDivElement | null>(null), asks: useRef<HTMLDivElement | null>(null), usage: useRef<HTMLDivElement | null>(null), system: useRef<HTMLDivElement | null>(null) };
  /** Natural height of a section's content (header + body), measured even while folded. */
  const contentHeight = (k: keyof typeof folded) => {
    // panel element > library wrapper > the section's own root (.side-view / .usage-bars / .sysmon)
    const root = secEls[k].current?.firstElementChild?.firstElementChild as HTMLElement | null;
    if (!root) return 0;
    // Intrinsic height: a stretching body (flex: 1) is measured by where its last child ends, not by the room it fills.
    return [...root.children].reduce((h, el) => {
      const c = el as HTMLElement;
      const last = c.lastElementChild as HTMLElement | null;
      const cs = getComputedStyle(c);
      const end = last ? last.getBoundingClientRect().bottom - c.getBoundingClientRect().top + c.scrollTop + parseFloat(cs.paddingBottom || '0') : 0;
      // A growing body fills whatever room it gets, so only its content counts; fixed parts (headers) count as they are.
      const base = parseFloat(cs.flexGrow || '0') > 0 ? 0 : c.offsetHeight;
      return h + Math.ceil(Math.max(base, end));
    }, 0);
  };
  /**
   * Lay the three sections out in one go (sizing them one by one lets each steal room from its neighbour):
   * Kullanım and Sistem get what their content needs, Projeler the rest; short on room, Sistem gives first.
   */
  const sideGroup = useGroupRef();
  const fitSections = () => {
    const g = sideGroup.current;
    const total = secEls.projects.current?.parentElement?.getBoundingClientRect().height ?? 0;
    if (!g || !total) return;
    const isFolded = (k: keyof typeof folded) => !!secRefs[k].current?.isCollapsed();
    const fit = (k: 'asks' | 'usage' | 'system', min: number, max: number) => (isFolded(k) ? HEAD : Math.max(min, Math.min(contentHeight(k) + 2, max)));
    const asks = fit('asks', 56, 360);
    let usage = fit('usage', 60, 260);
    let system = fit('system', 160, 440);
    const room = total - 3 * 6; // separators
    let projects = isFolded('projects') ? HEAD : room - asks - usage - system;
    if (!isFolded('projects') && projects < 120) {
      system = Math.max(isFolded('system') ? HEAD : 160, system - (120 - projects));
      projects = room - asks - usage - system;
    }
    if (isFolded('projects')) {
      // Projeler folded: the others share the room, Sistem first.
      system = isFolded('system') ? HEAD : room - HEAD - asks - usage;
    }
    const pct = (px: number) => (px / room) * 100;
    g.setLayout({ projects: pct(projects), asks: pct(asks), usage: pct(usage), system: pct(room - projects - asks - usage) });
  };
  const toggleSec = (k: keyof typeof folded) => {
    const r = secRefs[k].current;
    if (!r) return;
    if (r.isCollapsed()) r.expand();
    else r.collapse();
    // expand() alone goes back to the minimum size, and a fold hands its room to a neighbour: re-fit both.
    requestAnimationFrame(() => requestAnimationFrame(fitSections));
  };

  // Sections re-fit by themselves whenever what they show changes size (data arriving after a machine
  // switch, a question added, a list growing). A drag by hand stays until the content itself changes.
  const narrow = useNarrow();
  const fitKey = useRef('');
  useEffect(() => {
    if (side !== 'projects' || narrow) return;
    fitKey.current = '';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const total = Math.round(secEls.projects.current?.parentElement?.getBoundingClientRect().height ?? 0);
        const key = [total, ...(['asks', 'usage', 'system'] as const).map((k) => `${secRefs[k].current?.isCollapsed() ? 'f' : contentHeight(k)}`)].join(',');
        if (key === fitKey.current) return;
        fitKey.current = key;
        fitSections();
      }, 120);
    };
    const mo = new MutationObserver(check);
    for (const k of ['asks', 'usage', 'system'] as const) {
      const el = secEls[k].current;
      if (el) mo.observe(el, { childList: true, subtree: true });
    }
    window.addEventListener('resize', check);
    check();
    return () => {
      clearTimeout(timer);
      mo.disconnect();
      window.removeEventListener('resize', check);
    };
  }, [side, narrow]);
  useEffect(() => onConnection(setOnline), []);
  useEffect(() => {
    if (online) void loadAdapters().catch(() => {});
  }, [online]);
  useEffect(() => {
    if (projects.length && (!active || !projects.some((p) => p.id === active))) setActive(projects[0].id);
  }, [projects, active]);
  useEffect(() => {
    if (active) localStorage.setItem(ACTIVE_KEY, active);
  }, [active]);

  const current = projects.find((p) => p.id === active) ?? null;

  const [drawer, setDrawer] = useState(false);
  const pickActivity = (id: SideView) => {
    if (narrow) {
      if (side === id && drawer) setDrawer(false);
      else {
        setSide(id);
        setDrawer(true);
      }
      return;
    }
    const panel = sidePanel.current;
    if (id === side && panel && !panel.isCollapsed()) panel.collapse();
    else {
      setSide(id);
      panel?.expand();
    }
  };

  const editorMain = (
            <main className="editor">
              <RemoteDown online={online} />
              <div className="editor-tabs">
                {projects.map((p) => {
                  const st = byId[p.id];
                  const alert = (st?.agents.developer.approvals.length ?? 0) + (st?.agents.manager.approvals.length ?? 0);
                  return (
                    <button key={p.id} className={`etab ${p.id === active ? 'active' : ''}`} onClick={() => setActive(p.id)} title={p.path}>
                      <StateDot state={st?.agents.manager.state ?? 'stopped'} title={t('Yönetici')} />
                      <StateDot state={st?.agents.developer.state ?? 'stopped'} title={t('Yazılımcı')} />
                      {p.settings.auditor && <StateDot state={st?.agents.auditor.state ?? 'stopped'} title={t('Denetçi')} />}
                      <span>{p.name}</span>
                      {alert + (st?.attention?.length ?? 0) > 0 && <span className="badge warn">{alert + (st?.attention?.length ?? 0)}</span>}
                      {p.settings.fullAuto && p.running && (
                        <span className="badge auto" title={t('Tam otomatik')}>
                          <Zap />
                        </span>
                      )}
                    </button>
                  );
                })}
                <button className="etab add" onClick={() => setCreating(true)} title={t('Proje ekle')}>
                  <Plus />
                </button>
              </div>
              {current ? (
                <ProjectView key={current.id} project={current} />
              ) : (
                machine && !online ? (
                  <div className="empty">
                    <h2>{t('Uzak makine bekleniyor…')}</h2>
                    <p className="muted small">{t('Bağlantı gelince projeleri burada görünür.')}</p>
                  </div>
                ) : (
                <div className="empty">
                  <h2>{t('Henüz proje yok')}</h2>
                  <button className="primary" onClick={() => setCreating(true)}>
                    {t('İlk projeyi ekle')}
                  </button>
                </div>
                )
              )}
            </main>
  );
  // Phone: no resizable split; the sidebar is a drawer over the page.
  const sideContent =
    side === 'projects' ? (
      <div className="m-side-stack">
        <MachineSwitcher />
        <ProjectsView
          active={active}
          onSelect={(id) => (setActive(id), setDrawer(false))}
          onNew={() => (setCreating(true), setDrawer(false))}
        />
        <UserAsks />
        <UsageBars />
        <SystemMonitor />
      </div>
    ) : side === 'agents' ? (
      <AgentsView project={current} />
    ) : (
      <SettingsView />
    );

  return (
    <div className="shell">
      <ReleaseBanner />
      <div className="workbench">
        <nav className="activity-bar">
          <img className="brand-logo" src={logo} alt="SelfDrive" title="SelfDrive" draggable={false} />
          {ACTIVITIES.map((a) => (
            <button key={a.id} className={side === a.id ? 'active' : ''} title={a.label} onClick={() => pickActivity(a.id)}>
              <a.icon />
            </button>
          ))}
          <div className="spacer" />
          <InboxBell onOpenProject={(id) => (setActive(id), setDrawer(false))} />
          <button className="help-btn" title={t('SelfDrive hakkında')} onClick={() => setAbout(true)}>
            <Info />
          </button>
          <button className="help-btn" title={t('Kullanım kılavuzu')} onClick={() => setHelp(true)}>
            <HelpIcon />
          </button>
        </nav>
        {narrow ? (
          <div className="m-main">
            {editorMain}
            {drawer && (
              <>
                <div className="m-drawer-bg" onClick={() => setDrawer(false)} />
                <aside className="sidebar m-drawer">{sideContent}</aside>
              </>
            )}
          </div>
        ) : (
        <Group orientation="horizontal" className="workbench-split" defaultLayout={layout.defaultLayout} onLayoutChanged={layout.onLayoutChanged}>
          <Panel id="sidebar" panelRef={sidePanel} defaultSize={260} minSize={190} maxSize="45%" collapsible collapsedSize={0}>
            <aside className="sidebar">
              {side === 'projects' && <MachineSwitcher />}
              {side === 'projects' && (
                <Group orientation="vertical" className="fill" groupRef={sideGroup} defaultLayout={sideLayout.defaultLayout} onLayoutChanged={sideLayout.onLayoutChanged}>
                  <Panel id="projects" panelRef={secRefs.projects} elementRef={secEls.projects} minSize={80} collapsible collapsedSize={HEAD} onResize={secResize('projects')}>
                    <ProjectsView active={active} onSelect={setActive} onNew={() => setCreating(true)} collapsed={folded.projects} onToggle={() => toggleSec('projects')} />
                  </Panel>
                  <Separator className="sep horizontal" />
                  <Panel id="asks" panelRef={secRefs.asks} elementRef={secEls.asks} defaultSize={90} minSize={56} collapsible collapsedSize={HEAD} onResize={secResize('asks')}>
                    <UserAsks collapsed={folded.asks} onToggle={() => toggleSec('asks')} />
                  </Panel>
                  <Separator className="sep horizontal" />
                  <Panel id="usage" panelRef={secRefs.usage} elementRef={secEls.usage} defaultSize={110} minSize={60} collapsible collapsedSize={HEAD} onResize={secResize('usage')}>
                    <UsageBars collapsed={folded.usage} onToggle={() => toggleSec('usage')} />
                  </Panel>
                  <Separator className="sep horizontal" />
                  <Panel id="system" panelRef={secRefs.system} elementRef={secEls.system} defaultSize={300} minSize={120} collapsible collapsedSize={HEAD} onResize={secResize('system')}>
                    <SystemMonitor collapsed={folded.system} onToggle={() => toggleSec('system')} />
                  </Panel>
                </Group>
              )}
              {side === 'agents' && <AgentsView project={current} />}
              {side === 'settings' && <SettingsView />}
            </aside>
          </Panel>
          <Separator className="sep vertical" />
          <Panel id="main" minSize="40%">
            {editorMain}
          </Panel>
        </Group>
        )}
      </div>
      <StatusBar online={online} project={current} />
      <ScreenFlash />
      <UpdateOverlay online={online} />
      <Suspense fallback={null}>
        {about && <AboutDialog onClose={() => setAbout(false)} onRetro={() => (setAbout(false), setRetro(true))} />}
        {retro && <RetroDesktop onExit={() => setRetro(false)} />}
      </Suspense>
      {help && <HelpBook onClose={() => (localStorage.setItem('selfdrive.helpSeen', '1'), setHelp(false))} />}
      {creating && (
        <NewProjectDialog
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setActive(id);
          }}
        />
      )}
    </div>
  );
}
