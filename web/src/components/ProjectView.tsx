import { useEffect, useState } from 'react';
import { Group, Panel, Separator, useDefaultLayout, usePanelRef } from 'react-resizable-panels';
import type { Project } from '../../../server/types.ts';
import { api } from '../api.ts';
import { loadProject, useStore } from '../store.ts';
import { AgentBar } from './AgentBar.tsx';
import { Approvals } from './Approvals.tsx';
import { ManagerChat } from './ManagerChat.tsx';
import { DevTerminal } from './DevTerminal.tsx';
import { Kanban } from './Kanban.tsx';
import { Timeline } from './Timeline.tsx';
import { Triggers } from './Triggers.tsx';
import { Messages } from './Messages.tsx';
import { Subagents } from './Subagents.tsx';
import { AttentionDialog } from './AttentionDialog.tsx';
import { Processes } from './Processes.tsx';
import { ProjectToolbar } from './ProjectToolbar.tsx';
import { SharedMailbox } from './SharedMailbox.tsx';
import { useShared } from './SharedProject.tsx';
import { ChevronDown, FileBarChart, Wand2, FileText, GitCommitHorizontal, History, Library, Maximize2, ScanSearch, ShieldCheck, X } from 'lucide-react';
import { SkillsPanel } from './SkillsPanel.tsx';
import { DocsPanel } from './DocsPanel.tsx';
import { WatchdogBuddy, WatchdogModal } from './Watchdog.tsx';
import { PointsPanel } from './PointsPanel.tsx';
import { VerificationPanel } from './VerificationPanel.tsx';
import { AuditorPanel } from './AuditorPanel.tsx';
import { Tip } from './ui.tsx';
import { STATE_LABEL, StateDot } from './bits.tsx';
import { KanbanHistory } from './KanbanHistory.tsx';
import { ReportView } from './ReportView.tsx';
import { clearReportNotice } from '../store.ts';
import { HoldOverlay } from './HoldOverlay.tsx';
import { PlanningWizard } from './PlanningWizard.tsx';
import { useAway } from '../away.ts';
import { useNarrow } from '../narrow.ts';
import { useTurnFlash } from '../flash.tsx';
import { fmtTime, t } from '../i18n.tsx';

type BottomTab = 'kanban' | 'history' | 'messages' | 'subagents' | 'processes' | 'timeline' | 'triggers';

export function ProjectView({ project }: { project: Project }) {
  const st = useStore((s) => s.byId[project.id]);
  const [tab, setTab] = useState<BottomTab>(() => (localStorage.getItem('selfdrive.bottomTab') as BottomTab) || 'kanban');
  const bottom = usePanelRef();
  /** Set when the user comes back after a while: the moment they left, for "sen yokken" and the history tab. */
  const away = useAway();
  const [guardOpen, setGuardOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(() => sessionStorage.getItem('selfdrive.planFor') === project.id);
  useEffect(() => {
    if (sessionStorage.getItem('selfdrive.planFor') === project.id) {
      sessionStorage.removeItem('selfdrive.planFor');
      setPlanOpen(true);
    }
  }, [project.id]);
  // When the manager has something for the user (stack options, a plan), bring the wizard up.
  const planStage = project.planning?.stage;
  useEffect(() => {
    if (planStage === 'choose' || planStage === 'review') setPlanOpen(true);
  }, [planStage, project.planning?.round]);
  /** "Göz at": the pause overlay is shrunk into the address bar. */
  const [holdPeek, setHoldPeek] = useState(false);
  useEffect(() => {
    if (!project.hold) setHoldPeek(false);
  }, [!!project.hold]);
  const [reportSrc, setReportSrc] = useState<{ since: number } | { id: string } | null>(null);
  const daily = useStore((s) => s.reportNotice);
  const turnFlash = useTurnFlash(project.id, { manager: st?.agents.manager.state, developer: st?.agents.developer.state, auditor: st?.agents.auditor.state });
  const [kanbanFull, setKanbanFull] = useState(false);
  /** Alerts the user put aside with "Sonra" (until reopened from the bell). */
  const [later, setLater] = useState<number[]>([]);
  const asks = st?.attention ?? [];
  // Plain questions wait on the sidebar list ("Onayını bekleyenler"); only approvals SelfDrive applies itself
  // (fuse, skills) still open in the middle of the screen.
  const shown = asks.find((a) => a.action && !later.includes(a.id)) ?? null;
  useEffect(() => {
    // Make an open alert visible even from another browser tab.
    const base = 'SelfDrive';
    document.title = asks.length ? `(!) ${project.name} — ${base}` : base;
    if (asks.length && 'Notification' in window && Notification.permission === 'granted' && document.hidden)
      new Notification(t('{project}: ajan seni bekliyor', { project: project.name }), { body: asks[asks.length - 1].need });
  }, [asks.length, asks[asks.length - 1]?.id]);
  const vLayout = useDefaultLayout({ id: 'selfdrive-vertical', storage: localStorage });
  const hLayout = useDefaultLayout({ id: 'selfdrive-agents', storage: localStorage });
  const rLayout = useDefaultLayout({ id: 'selfdrive-right', storage: localStorage });
  const narrow = useNarrow();
  const [mtab, setMtab] = useState<'manager' | 'developer' | 'auditor' | 'board'>('manager');
  const [right, setRight] = useState<'verify' | 'auditor' | 'skills' | 'docs' | 'watchdog' | 'points' | null>(() => {
    // per project: opening a side panel in one project must not open it in the others
    const v = localStorage.getItem(`selfdrive.right.${project.id}`);
    return v && v !== 'watchdog' ? (v as any) : null; // the watchdog moved to a modal
  });
  const toggleRight = (v: 'verify' | 'auditor' | 'skills' | 'docs' | 'watchdog' | 'points') => {
    // On a phone the auditor is a tab of its own, not a side sheet.
    if (narrow && v === 'auditor' && project.settings.auditor) {
      setMtab('auditor');
      return;
    }
    const next = right === v ? null : v;
    setRight(next);
    if (next) localStorage.setItem(`selfdrive.right.${project.id}`, next);
    else localStorage.removeItem(`selfdrive.right.${project.id}`);
  };

  useEffect(() => {
    void loadProject(project.id);
  }, [project.id]);
  useEffect(() => localStorage.setItem('selfdrive.bottomTab', tab), [tab]);
  useEffect(() => {
    if (!kanbanFull) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setKanbanFull(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [kanbanFull]);

  if (!st) return <div className="empty">{t('Yükleniyor…')}</div>;
  const s = project.settings;
  const live = st.agents.manager.state !== 'stopped' || st.agents.developer.state !== 'stopped';
  const runningSubs = st.subagents.filter((x) => x.status === 'running').length;
  const pendingMsgs = st.messages.filter((m) => m.status === 'pending').length;

  const openTab = (next: BottomTab) => {
    if (next === tab && bottom.current && !bottom.current.isCollapsed()) bottom.current.collapse();
    else {
      setTab(next);
      bottom.current?.expand();
    }
  };

  const managerPane = (
    <section className={`pane role-manager is-${st.agents.manager.state} ${turnFlash.manager ? `flash-${turnFlash.manager}` : ''}`}>
                      <AgentBar project={project} role="manager" status={st.agents.manager} />
                      <Approvals projectId={project.id} status={st.agents.manager} />
                      <ManagerChat project={project} items={st.chat.manager ?? []} status={st.agents.manager} />
                    </section>
  );
  const developerPane = (
    <section className={`pane role-developer is-${st.agents.developer.state} ${turnFlash.developer ? `flash-${turnFlash.developer}` : ''}`}>
                      <AgentBar project={project} role="developer" status={st.agents.developer} />
                      <Approvals projectId={project.id} status={st.agents.developer} />
                      <DevTerminal project={project} status={st.agents.developer} chat={st.chat.developer ?? []} />
                    </section>
  );
  const bottomPane = (
    <section className="pane bottom">
                  <div className="panel-tabs">
                    <button className={tab === 'kanban' ? 'active' : ''} onClick={() => openTab('kanban')}>
                      {t('KANBAN')} <span className="count">{st.tasks.filter((t) => t.status !== 'done').length}</span>
                    </button>
                    <button className={tab === 'history' ? 'active' : ''} onClick={() => openTab('history')} title={t('Kanban geçmişi: hangi görev ne zaman nereye gitti')}>
                      {t('GEÇMİŞ')}
                    </button>
                    <button className={tab === 'messages' ? 'active' : ''} onClick={() => openTab('messages')}>
                      {t('İLETİŞİM')} {pendingMsgs > 0 && <span className="count warn">{pendingMsgs}</span>}
                    </button>
                    <button className={tab === 'subagents' ? 'active' : ''} onClick={() => openTab('subagents')}>
                      {t('SUBAGENTLAR')} {runningSubs > 0 ? <span className="count live">{runningSubs}</span> : <span className="count">{st.subagents.length}</span>}
                    </button>
                    <button className={tab === 'processes' ? 'active' : ''} onClick={() => openTab('processes')}>
                      {t('SÜREÇLER')}{' '}
                      {(() => {
                        const n = (st.processes ?? []).reduce((acc, a) => acc + a.processes.filter((p) => p.kind !== 'system').length, 0);
                        const left = (st.leftBehind ?? []).length;
                        const live = st.agents.manager.tool || st.agents.developer.tool;
                        return (
                          <>
                            <span className={`count ${live ? 'live' : ''}`}>{n}</span>
                            {left > 0 && (
                              <span className="count warn" title={t('Ajanların geride bıraktığı süreçler')}>
                                +{left}
                              </span>
                            )}
                          </>
                        );
                      })()}
                    </button>
                    <button className={tab === 'timeline' ? 'active' : ''} onClick={() => openTab('timeline')}>
                      {t('AKIŞ')}
                    </button>
                    <button className={tab === 'triggers' ? 'active' : ''} onClick={() => openTab('triggers')}>
                      {t('TETİKLEYİCİLER')} <span className="count">{st.triggers.length}</span>
                    </button>
                    <span className="spacer" />
                    <button className="ghost" title={t("Kanban'ı tam ekran aç")} onClick={() => setKanbanFull(true)}>
                      <Maximize2 />
                    </button>
                    <button
                      className="ghost"
                      title={t('Paneli daralt / genişlet')}
                      onClick={() => (bottom.current?.isCollapsed() ? bottom.current.expand() : bottom.current?.collapse())}
                    >
                      <ChevronDown />
                    </button>
                  </div>
                  <div className="panel-body">
                    {tab === 'kanban' && <Kanban projectId={project.id} tasks={st.tasks} evidence={st.evidence} verifying={st.verifying} active={st.runtime?.currentTask ?? null} working={st.agents.developer.state === 'working'} settings={project.settings} />}
                    {tab === 'history' && <KanbanHistory projectId={project.id} tasks={st.tasks} evidence={st.evidence ?? []} awayFrom={away.since} />}
                    {tab === 'messages' && <Comms project={project} messages={st.messages} />}
                    {tab === 'subagents' && <Subagents projectId={project.id} subagents={st.subagents} />}
                    {tab === 'processes' && <Processes projectId={project.id} data={st.processes ?? []} left={st.leftBehind ?? []} tmp={st.tmp ?? null} agents={st.agents} />}
                    {tab === 'timeline' && <Timeline events={st.events} />}
                    {tab === 'triggers' && <Triggers projectId={project.id} triggers={st.triggers} />}
                  </div>
                </section>
  );
  const showRight = !!right && (right !== 'verify' || project.settings.auditor);
  const rightContent = (
    <>
      {right === 'verify' && project.settings.auditor && (
                  <VerificationPanel project={project} tasks={st.tasks} evidence={st.evidence ?? []} verifying={st.verifying ?? []} />
                )}
                {right === 'skills' && <SkillsPanel project={project} />}
                {right === 'docs' && <DocsPanel project={project} />}
                {right === 'points' && <PointsPanel project={project} />}
                {right === 'auditor' && <AuditorPanel project={project} status={st.agents.auditor} items={st.chat.auditor ?? []} flash={turnFlash.auditor} />}
    </>
  );

  return (
    <div className="project">
      <ProjectToolbar
        project={project}
        live={live}
        hasWork={st.tasks.some((t) => t.status !== 'done')}
        alerts={asks.length}
        onShowAlerts={() => setLater([])}
        peek={holdPeek}
        onExpandHold={() => setHoldPeek(false)}
        onPlan={() => setPlanOpen(true)}
        onOpenTriggers={() => (setTab('triggers'), bottom.current?.expand(), narrow && setMtab('board'))}
        onOpenWatchdog={() => setGuardOpen(true)}
      />
      {project.planning && project.planning.stage !== 'accepted' && !planOpen && (
        <div className="away-banner plan">
          <Wand2 />
          <span>
            {project.planning.stage === 'choose'
              ? t('Projelendirme: teknoloji seçenekleri hazır, seçimini bekliyor.')
              : project.planning.stage === 'review'
                ? t('Projelendirme: plan hazır, incelemeni bekliyor.')
                : t('Projelendirme sürüyor: yönetici çalışıyor.')}
          </span>
          <button className="primary" onClick={() => setPlanOpen(true)}>
            {t('Aç')}
          </button>
        </div>
      )}
      {planOpen && <PlanningWizard project={project} onClose={() => setPlanOpen(false)} />}

      {away.banner && away.since && tab !== 'history' && (
        <div className="away-banner">
          <History />
          <span>
            {t("Sen yokken ({time}'den beri) olanlara bak:", { time: fmtTime(away.since, { hour: '2-digit', minute: '2-digit' }) })}
          </span>
          <button className="primary" onClick={() => (setReportSrc({ since: away.since! }), away.dismiss())}>
            {t('Raporu aç')}
          </button>
          <button onClick={() => (openTab('history'), away.dismiss())}>{t('Geçmişi aç')}</button>
          <button className="ghost" onClick={away.dismiss}>
            {t('Kapat')}
          </button>
        </div>
      )}
      {daily && daily.projectId === project.id && (
        <div className="away-banner">
          <FileBarChart />
          <span>
            {daily.title} — {daily.summary}
          </span>
          <button className="primary" onClick={() => (setReportSrc({ id: daily.id }), clearReportNotice())}>
            {t('Aç')}
          </button>
          <button className="ghost" onClick={clearReportNotice}>
            {t('Kapat')}
          </button>
        </div>
      )}
      {guardOpen && <WatchdogModal onClose={() => setGuardOpen(false)} />}
      {reportSrc && <ReportView projectId={project.id} src={reportSrc} tasks={st.tasks} onClose={() => setReportSrc(null)} />}
      <div className="project-body">
        {project.hold && !holdPeek && <HoldOverlay project={project} agents={st.agents} onPeek={() => setHoldPeek(true)} />}
        {narrow ? (
        <div className="m-work">
          <div className="m-tabs" role="tablist">
            <button className={`role-manager ${mtab === 'manager' ? 'on' : ''}`} onClick={() => setMtab('manager')}>
              <StateDot state={st.agents.manager.state} /> {t('Yönetici')}
            </button>
            <button className={`role-developer ${mtab === 'developer' ? 'on' : ''}`} onClick={() => setMtab('developer')}>
              <StateDot state={st.agents.developer.state} /> {t('Yazılımcı')}
            </button>
            {project.settings.auditor && (
              <button className={`role-auditor ${mtab === 'auditor' ? 'on' : ''}`} onClick={() => setMtab('auditor')}>
                <StateDot state={st.agents.auditor.state} /> {t('Denetçi')}
              </button>
            )}
            <button className={mtab === 'board' ? 'on' : ''} onClick={() => setMtab('board')}>
              {t('Kanban')} <span className="count">{st.tasks.filter((t) => t.status !== 'done').length}</span>
            </button>
          </div>
          <div className="m-body">
            {mtab === 'manager' && managerPane}
            {mtab === 'developer' && developerPane}
            {mtab === 'auditor' && project.settings.auditor && (
              <AuditorPanel project={project} status={st.agents.auditor} items={st.chat.auditor ?? []} flash={turnFlash.auditor} />
            )}
            {mtab === 'board' && bottomPane}
          </div>
          {showRight && !(right === 'auditor' && project.settings.auditor) && (
            <div className="m-sheet">
              <button className="m-sheet-back" onClick={() => toggleRight(right!)}>
                ‹ {t('Geri')}
              </button>
              {rightContent}
            </div>
          )}
        </div>
        ) : (
        <Group orientation="horizontal" className="fill" defaultLayout={rLayout.defaultLayout} onLayoutChanged={rLayout.onLayoutChanged}>
          <Panel id="work" minSize="40%">
            <Group orientation="vertical" className="fill" defaultLayout={vLayout.defaultLayout} onLayoutChanged={vLayout.onLayoutChanged}>
              <Panel id="agents" minSize="20%">
                <Group orientation="horizontal" className="fill" defaultLayout={hLayout.defaultLayout} onLayoutChanged={hLayout.onLayoutChanged}>
                  <Panel id="manager" defaultSize="38" minSize={300}>
                    {managerPane}
                  </Panel>
                  <Separator className="sep vertical" />
                  <Panel id="developer" minSize={320}>
                    {developerPane}
                  </Panel>
                </Group>
              </Panel>
              <Separator className="sep horizontal" />
              <Panel id="bottom" panelRef={bottom} defaultSize="34" minSize={120} collapsible collapsedSize={30}>
                {bottomPane}
              </Panel>
            </Group>
          </Panel>
          {showRight && (
            <>
              <Separator className="sep vertical" />
              <Panel id="right" defaultSize={380} minSize={280} maxSize="55%">
                {rightContent}
              </Panel>
            </>
          )}
        </Group>
        )}
        <nav className="right-bar">
          {/* Group 1: independent verification — the auditor, and (when it is on) its audit history right below */}
          <Tip
            label={project.settings.auditor ? t('Denetçi açık') : t('Denetçi kapalı')}
            hint={
              project.settings.auditor
                ? `${STATE_LABEL[st.agents.auditor.state]}${st.agents.auditor.activity ? ` — ${st.agents.auditor.activity}` : ''}`
                : t('Bağımsız doğrulama ajanı ekle')
            }
            side="left"
          >
            <button
              className={`${right === 'auditor' ? 'active' : ''} ${project.settings.auditor ? 'rb-on' : 'rb-off'} rb-s-${project.settings.auditor ? st.agents.auditor.state : 'off'}`}
              onClick={() => toggleRight('auditor')}
              aria-label={t('Denetçi')} data-m={t('Denetçi')}
            >
              <ScanSearch />
              {project.settings.auditor && <span className={`rb-dot s-${st.agents.auditor.state}`} />}
            </button>
          </Tip>
          {project.settings.auditor && (
            <Tip label={t('Doğrulama')} hint={t("SelfDrive'ın gözlemleri, bitti kontrolleri ve kararlar — görev görev")} side="left">
              <button className={right === 'verify' ? 'active' : ''} onClick={() => toggleRight('verify')} aria-label={t('Doğrulama')} data-m={t('Doğrula')}>
                <ShieldCheck />
                {(st.verifying?.length ?? 0) > 0 && <span className="rb-badge live">{st.verifying!.length}</span>}
              </button>
            </Tip>
          )}
          <span className="rb-sep" />
          {/* Group 2: what the agents know */}
          <Tip label={t("Skill'ler")} hint={t('{n} skill açık — proje bazında aç/kapa, oku, düzenle', { n: project.settings.skills.length })} side="left">
            <button className={right === 'skills' ? 'active' : ''} onClick={() => toggleRight('skills')} aria-label={t("Skill'ler")} data-m={t('Skill')}>
              <Library />
              {project.settings.skills.length > 0 && <span className="rb-badge">{project.settings.skills.length}</span>}
            </button>
          </Tip>
          <Tip label={t('Belgeler')} hint={t("Ajanların okuyacağı ek belgeler — projede durur, CLAUDE.md / AGENTS.md'ye otomatik eklenir")} side="left">
            <button className={right === 'docs' ? 'active' : ''} onClick={() => toggleRight('docs')} aria-label={t('Belgeler')} data-m={t('Belge')}>
              <FileText />
            </button>
          </Tip>
          <Tip label={t('Kontrol noktaları')} hint={t("Biten görevlerin git kaydı: commit'ler, değişen satırlar, tek tıkla geri alma")} side="left">
            <button className={right === 'points' ? 'active' : ''} onClick={() => toggleRight('points')} aria-label={t('Kontrol noktaları')} data-m="Git">
              <GitCommitHorizontal />
            </button>
          </Tip>
          <span className="rb-spacer" />
          <WatchdogBuddy active={guardOpen} onClick={() => setGuardOpen(true)} />
        </nav>
      </div>
      {shown && <AttentionDialog projectId={project.id} projectName={project.name} attention={shown} onLater={() => setLater([...later, shown.id])} />}
      {kanbanFull && (
        <div className="fullscreen-bg" onMouseDown={(e) => e.target === e.currentTarget && setKanbanFull(false)}>
          <div className="fullscreen">
            <div className="fullscreen-head">
              <b>{t('{project} · Kanban', { project: project.name })}</b>
              <span className="muted small">
                {t('{n} kart · {open} açık', { n: st.tasks.length, open: st.tasks.filter((x) => x.status !== 'done').length })}
              </span>
              <span className="spacer" />
              <span className="muted small">{t('Esc ile kapat')}</span>
              <button className="ghost" onClick={() => setKanbanFull(false)} title={t('Kapat')}>
                <X />
              </button>
            </div>
            <Kanban projectId={project.id} tasks={st.tasks} evidence={st.evidence} verifying={st.verifying} active={st.runtime?.currentTask ?? null} working={st.agents.developer.state === 'working'} settings={project.settings} />
          </div>
        </div>
      )}
    </div>
  );
}

/** İletişim: this machine's agents talking, and — for a shared project — the mailbox with the other machine. */
function Comms({ project, messages }: { project: Project; messages: Parameters<typeof Messages>[0]['messages'] }) {
  const [sh] = useShared(project.id);
  const [view, setView] = useState<'local' | 'shared'>(() => (localStorage.getItem('selfdrive.commsView') as 'local' | 'shared') || 'local');
  const pick = (v: 'local' | 'shared') => (setView(v), localStorage.setItem('selfdrive.commsView', v));
  if (!sh?.links.length) return <Messages messages={messages} />;
  const peer = sh.links.map((l) => l.peerName).join(', ');
  return (
    <div className="comms">
      <div className="comms-switch">
        <div className="seg small">
          <button className={view === 'local' ? 'active' : ''} onClick={() => pick('local')}>
            {t('Bu makinede')}
          </button>
          <button className={view === 'shared' ? 'active' : ''} onClick={() => pick('shared')}>
            {t('Makineler arası · {peer}', { peer })}
          </button>
        </div>
      </div>
      {view === 'local' ? <Messages messages={messages} /> : <SharedMailbox project={project} peerName={peer} />}
    </div>
  );
}
