import { useEffect, useState } from 'react';
import { Activity, Bot, Cog, ExternalLink, Plug, Server, SquareTerminal, Workflow, X } from 'lucide-react';
import type { AgentProcesses, AgentStatus, ProcInfo, Role } from '../../../server/types.ts';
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

const age = (s: number) => (s < 90 ? t('{n}s', { n: s }) : s < 5400 ? t('{n}dk', { n: Math.round(s / 60) }) : t('{h}sa', { h: (s / 3600).toFixed(1) }));

/** What each agent is running right now: the tool call in flight and every OS process under it. */
export function Processes({ projectId, data, agents }: { projectId: string; data: AgentProcesses[]; agents: Record<Role, AgentStatus> }) {
  const [fresh, setFresh] = useState<AgentProcesses[] | null>(null);
  const [showSystem, setShowSystem] = useState(false);
  const [now, setNow] = useState(Date.now());
  const confirm = useConfirm();
  const alert = useAlert();

  // The pushed list changes only when processes come or go; poll for live cpu/age while the panel is open.
  useEffect(() => {
    let alive = true;
    const load = () => api<AgentProcesses[]>('GET', `/projects/${projectId}/processes`).then((x) => alive && setFresh(x)).catch(() => {});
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

  const list = fresh && fresh.length ? fresh : data;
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
