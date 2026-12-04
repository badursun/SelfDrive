import { useEffect, useState } from 'react';
import { Group, Panel, Separator, useDefaultLayout, usePanelRef } from 'react-resizable-panels';
import { onConnection } from './api.ts';
import { loadAdapters, useServerSync, useStore } from './store.ts';
import { NewProjectDialog } from './components/NewProjectDialog.tsx';
import { ProjectView } from './components/ProjectView.tsx';
import { StatusBar } from './components/StatusBar.tsx';
import { SystemMonitor } from './components/SystemMonitor.tsx';
import { ScreenFlash } from './flash.tsx';
import { UpdateOverlay } from './components/UpdateOverlay.tsx';
import logo from './assets/selfdrive-vertical-logo.png';
import { AgentsView, ProjectsView, SettingsView } from './components/Sidebar.tsx';
import { StateDot } from './components/bits.tsx';
import { Bot, FolderKanban, Plus, Settings, Zap, type LucideIcon } from 'lucide-react';

const ACTIVE_KEY = 'selfdrive.active';
type SideView = 'projects' | 'agents' | 'settings';

const ACTIVITIES: { id: SideView; icon: LucideIcon; label: string }[] = [
  { id: 'projects', icon: FolderKanban, label: 'Projeler' },
  { id: 'agents', icon: Bot, label: 'Ajanlar: sistem promptu, skill, MCP araçları' },
  { id: 'settings', icon: Settings, label: 'Genel ayarlar' },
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
  const sideLayout = useDefaultLayout({ id: 'selfdrive-side', storage: localStorage });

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

  const pickActivity = (id: SideView) => {
    const panel = sidePanel.current;
    if (id === side && panel && !panel.isCollapsed()) panel.collapse();
    else {
      setSide(id);
      panel?.expand();
    }
  };

  return (
    <div className="shell">
      <div className="workbench">
        <nav className="activity-bar">
          <img className="brand-logo" src={logo} alt="SelfDrive" title="SelfDrive" draggable={false} />
          {ACTIVITIES.map((a) => (
            <button key={a.id} className={side === a.id ? 'active' : ''} title={a.label} onClick={() => pickActivity(a.id)}>
              <a.icon />
            </button>
          ))}
          <div className="spacer" />
        </nav>
        <Group orientation="horizontal" className="workbench-split" defaultLayout={layout.defaultLayout} onLayoutChanged={layout.onLayoutChanged}>
          <Panel id="sidebar" panelRef={sidePanel} defaultSize={260} minSize={190} maxSize="45%" collapsible collapsedSize={0}>
            <aside className="sidebar">
              {side === 'projects' && (
                <Group orientation="vertical" className="fill" defaultLayout={sideLayout.defaultLayout} onLayoutChanged={sideLayout.onLayoutChanged}>
                  <Panel id="projects" minSize={120}>
                    <ProjectsView active={active} onSelect={setActive} onNew={() => setCreating(true)} />
                  </Panel>
                  <Separator className="sep horizontal" />
                  <Panel id="system" defaultSize={360} minSize={32} collapsible collapsedSize={0}>
                    <SystemMonitor />
                  </Panel>
                </Group>
              )}
              {side === 'agents' && <AgentsView project={current} />}
              {side === 'settings' && <SettingsView />}
            </aside>
          </Panel>
          <Separator className="sep vertical" />
          <Panel id="main" minSize="40%">
            <main className="editor">
              <div className="editor-tabs">
                {projects.map((p) => {
                  const st = byId[p.id];
                  const alert = (st?.agents.developer.approvals.length ?? 0) + (st?.agents.manager.approvals.length ?? 0);
                  return (
                    <button key={p.id} className={`etab ${p.id === active ? 'active' : ''}`} onClick={() => setActive(p.id)} title={p.path}>
                      <StateDot state={st?.agents.manager.state ?? 'stopped'} title="Yönetici" />
                      <StateDot state={st?.agents.developer.state ?? 'stopped'} title="Yazılımcı" />
                      <span>{p.name}</span>
                      {alert + (st?.attention?.length ?? 0) > 0 && <span className="badge warn">{alert + (st?.attention?.length ?? 0)}</span>}
                      {p.settings.fullAuto && p.running && (
                        <span className="badge auto" title="Tam otomatik">
                          <Zap />
                        </span>
                      )}
                    </button>
                  );
                })}
                <button className="etab add" onClick={() => setCreating(true)} title="Proje ekle">
                  <Plus />
                </button>
              </div>
              {current ? (
                <ProjectView key={current.id} project={current} />
              ) : (
                <div className="empty">
                  <h2>Henüz proje yok</h2>
                  <button className="primary" onClick={() => setCreating(true)}>
                    İlk projeyi ekle
                  </button>
                </div>
              )}
            </main>
          </Panel>
        </Group>
      </div>
      <StatusBar online={online} project={current} />
      <ScreenFlash />
      <UpdateOverlay online={online} />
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
