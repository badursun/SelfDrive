import { useEffect, useState } from 'react';
import { Activity, Bot, Cog, ExternalLink, Globe, HardDrive, Plug, Server, SquareTerminal, Trash2, Workflow, X } from 'lucide-react';
import type { AgentProcesses, AgentStatus, LeftProc, ProcInfo, ProjectProcesses, ProjectTmp, Role } from '../../../server/types.ts';
import { api } from '../api.ts';
import { useAlert, useConfirm } from './ui.tsx';
import { t, tx } from '../i18n.tsx';

const ROLE: Record<Role, string> = { manager: t('Yönetici'), developer: t('Yazılımcı'), auditor: t('Denetçi') };
const KIND: Record<ProcInfo['kind'], { label: string; icon: typeof Bot }> = {
  shell: { label: 'shell', icon: SquareTerminal },
  server: { label: t('sunucu'), icon: Server },
  mcp: { label: 'MCP', icon: Plug },
  agent: { label: t('ajan'), icon: Bot },
  system: { label: t('sistem'), icon: Cog },
  process: { label: t('süreç'), icon: Workflow },
};
const LEFT_KIND: Record<LeftProc['kind'], { label: string; icon: typeof Bot }> = { ...KIND, browser: { label: t('tarayıcı'), icon: Globe } };
const size = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb} MB`);

const age = (s: number) => (s < 90 ? t('{n}s', { n: s }) : s < 5400 ? t('{n}dk', { n: Math.round(s / 60) }) : t('{h}sa', { h: (s / 3600).toFixed(1) }));

/** What each agent is running right now: the tool call in flight and every OS process under it. */
export function Processes({
  projectId,
  data,
  left: pushedLeft,
  tmp: pushedTmp,
  agents,
}: {
  projectId: string;
  data: AgentProcesses[];
  left: LeftProc[];
  tmp: ProjectTmp | null;
  agents: Record<Role, AgentStatus>;
}) {
  const [fresh, setFresh] = useState<ProjectProcesses | null>(null);
  const [showSystem, setShowSystem] = useState(false);
  const [now, setNow] = useState(Date.now());
  const confirm = useConfirm();
  const alert = useAlert();

  // The pushed list changes only when processes come or go; poll for live cpu/age while the panel is open.
  useEffect(() => {
    let alive = true;
    // A paired machine on an older SelfDrive answers with the bare agent list.
    const load = () =>
      api<ProjectProcesses | AgentProcesses[]>('GET', `/projects/${projectId}/processes`)
        .then((x) => alive && setFresh(Array.isArray(x) ? { agents: x, left: [], tmp: null } : x))
        .catch(() => {});
    void load();
    const timer = setInterval(() => {
      void load();
      setNow(Date.now());
    }, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [projectId]);

  const list = fresh && fresh.agents.length ? fresh.agents : data;
  const left = fresh ? fresh.left : pushedLeft;
  const tmp = fresh?.tmp ?? pushedTmp;
  const stopAll = async () => {
    const ok = await confirm({
      title: t('Geride kalan {n} süreç durdurulsun mu?', { n: left.length }),
      description: t('Ajanların başlatıp kapatmadan bıraktığı süreçler (ve altlarında çalışanlar) durdurulur.'),
      confirmLabel: t('Hepsini durdur'),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api('POST', `/projects/${projectId}/left/stop`);
    } catch (e: any) {
      alert(t('Durdurulamadı'), e.message);
    }
  };
  const cleanTmp = async () => {
    const ok = await confirm({
      title: t('Geçici klasör temizlensin mi?'),
      description: t('Son bir saattir dokunulmayan ve çalışan bir sürecin kullanmadığı her şey silinir.'),
      confirmLabel: t('Temizle'),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api('POST', `/projects/${projectId}/tmp/clean`);
    } catch (e: any) {
      alert(t('Temizlenemedi'), e.message);
    }
  };
  const kill = async (p: ProcInfo, force = false) => {
    const ok = await confirm({
      title: force ? t('Süreç zorla durdurulsun mu (SIGKILL)? · pid {pid}', { pid: p.pid }) : t('Süreç durdurulsun mu? · pid {pid}', { pid: p.pid }),
      description: <code className="ad-code">{p.command.slice(0, 400)}</code>,
      confirmLabel: force ? t('Zorla durdur') : t('Durdur'),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api('POST', `/projects/${projectId}/processes/${p.pid}/kill`, { force });
    } catch (e: any) {
      alert(t('Durdurulamadı'), e.message);
    }
  };

  return (
    <div className="procs">
      <div className="procs-bar">
        <label className="check small">
          <input type="checkbox" checked={showSystem} onChange={(e) => setShowSystem(e.target.checked)} /> {t('sistem süreçlerini de göster (hook, caffeinate…)')}
        </label>
      </div>
      {left.length > 0 && (
        <section className="procs-agent procs-left">
          <div className="procs-head">
            <b>{t('Geride kalanlar')}</b>
            <span className="muted small">
              {t('{n} süreç', { n: left.reduce((n, l) => n + l.procs, 0) })} · {size(left.reduce((n, l) => n + l.memMb, 0))}
            </span>
            <span className="muted small procs-left-why">{t('Ajanların başlatıp kapatmadan bıraktıkları. Ekransız tarayıcıları SelfDrive 10 dakika sonra kendisi kapatır.')}</span>
            <button className="ghost small" onClick={stopAll}>
              {t('Hepsini durdur')}
            </button>
          </div>
          <ul className="procs-list">
            {left.map((p) => {
              const K = LEFT_KIND[p.kind];
              const asProc = { ...p, ppid: 1, depth: 1, kind: p.kind === 'browser' ? 'process' : p.kind } as ProcInfo;
              return (
                <li key={p.pid} className={`k-${p.kind}`}>
                  <K.icon />
                  <span className="chip">{K.label}</span>
                  <span className="chip">{ROLE[p.role]}</span>
                  <code className="procs-cmd" title={p.command}>
                    {p.command}
                  </code>
                  {p.ports.map((port) => (
                    <a key={port} className="chip port" href={`http://127.0.0.1:${port}`} target="_blank" rel="noreferrer" title={t('Aç')}>
                      :{port} <ExternalLink />
                    </a>
                  ))}
                  <span className="procs-num" title={t('Ne zamandır geride')}>
                    {age(Math.max(0, Math.round((now - p.leftAt) / 1000)))}
                  </span>
                  {p.reapAt !== null && (
                    <span className="procs-num muted" title={t('SelfDrive bu süre sonunda kapatacak')}>
                      ⏱ {age(Math.max(0, Math.round((p.reapAt - now) / 1000)))}
                    </span>
                  )}
                  <span className="procs-num" title={t('Süreç sayısı')}>
                    ×{p.procs}
                  </span>
                  <span className={`procs-num ${p.cpu > 50 ? 'hot' : ''}`} title="CPU">
                    {p.cpu.toFixed(0)}%
                  </span>
                  <span className="procs-num" title={t('Bellek')}>
                    {size(p.memMb)}
                  </span>
                  <span className="procs-num muted">{p.pid}</span>
                  <button className="ghost icon" title={t('Durdur (SIGTERM); Shift ile zorla')} onClick={(e) => kill(asProc, e.shiftKey)}>
                    <X />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {tmp && tmp.entries > 0 && (
        <div className="procs-tmp">
          <HardDrive />
          <span>
            {tx('Geçici klasör: <b>{size}</b> · {n} öğe', { size: size(tmp.sizeMb), n: tmp.entries })}
            <span className="muted small"> · {t('bir gündür dokunulmayanlar kendiliğinden silinir')}</span>
          </span>
          <code className="procs-cmd" title={tmp.path}>
            {tmp.path}
          </code>
          <button className="ghost small" onClick={cleanTmp}>
            <Trash2 /> {t('Temizle')}
          </button>
        </div>
      )}
      {(['manager', 'developer', 'auditor'] as Role[]).filter((r) => r !== 'auditor' || list.some((x) => x.role === 'auditor' && x.rootPid)).map((role) => {
        const a = list.find((x) => x.role === role);
        const st = agents[role];
        const procs = (a?.processes ?? []).filter((p) => showSystem || p.kind !== 'system');
        return (
          <section key={role} className="procs-agent">
            <div className="procs-head">
              <b>{ROLE[role]}</b>
              {a?.rootPid ? <span className="muted small">pid {a.rootPid}</span> : <span className="muted small">{t('kapalı')}</span>}
              <span className="muted small">{t('{n} süreç', { n: procs.length })}</span>
            </div>
            {st.tool && (
              <div className="procs-tool">
                <Activity className="spin-slow" />
                <span>
                  {tx('Şu an: <b>{tool}</b>', { tool: st.tool.name })}
                  {st.tool.detail && <code>{st.tool.detail}</code>}
                </span>
                <span className="muted small">{age(Math.max(0, Math.round((now - st.tool.since) / 1000)))}</span>
              </div>
            )}
            {procs.length === 0 && <div className="muted small procs-empty">{a?.rootPid ? t('Ajanın altında çalışan süreç yok.') : '—'}</div>}
            <ul className="procs-list">
              {procs.map((p) => {
                const K = KIND[p.kind];
                return (
                  <li key={p.pid} className={`k-${p.kind}`} style={{ paddingLeft: 8 + (p.depth - 1) * 16 }}>
                    <K.icon />
                    <span className="chip">{K.label}</span>
                    <code className="procs-cmd" title={p.command}>
                      {p.command}
                    </code>
                    {p.ports.map((port) => (
                      <a key={port} className="chip port" href={`http://127.0.0.1:${port}`} target="_blank" rel="noreferrer" title={t('Aç')}>
                        :{port} <ExternalLink />
                      </a>
                    ))}
                    <span className="procs-num" title={t('Çalışma süresi')}>
                      {age(p.ageSec)}
                    </span>
                    <span className={`procs-num ${p.cpu > 50 ? 'hot' : ''}`} title="CPU">
                      {p.cpu.toFixed(0)}%
                    </span>
                    <span className="procs-num" title={t('Bellek')}>
                      {p.memMb} MB
                    </span>
                    <span className="procs-num muted">{p.pid}</span>
                    <button className="ghost icon" title={t('Durdur (SIGTERM); Shift ile zorla')} onClick={(e) => kill(p, e.shiftKey)}>
                      <X />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
