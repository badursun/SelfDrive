import { useEffect, useState } from 'react';
import type { Project } from '../../../server/types.ts';
import { useStore } from '../store.ts';
import { STATE_LABEL, StateDot } from './bits.tsx';
import { Coffee, HeartPulse, Mail, Repeat, Wifi, WifiOff, Workflow } from 'lucide-react';
import { t } from '../i18n.tsx';

export function StatusBar({ online, project }: { online: boolean; project: Project | null }) {
  const global = useStore((s) => s.global);
  const st = useStore((s) => (project ? s.byId[project.id] : undefined));
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const hb = st?.runtime.nextHeartbeat ? Math.max(0, Math.round((st.runtime.nextHeartbeat - now) / 1000)) : null;
  const ctx = (p: number | null | undefined) => (p == null ? '' : ` ${p}%`);
  const s = project?.settings;

  return (
    <footer className={`statusbar ${s?.fullAuto && project?.running ? 'auto' : ''}`}>
      <span className={`with-icon ${online ? '' : 'bad'}`}>{online ? <><Wifi /> {t('bağlı')}</> : <><WifiOff /> {t('bağlantı yok')}</>}</span>
      {global?.caffeinated && (
        <span className="with-icon" title={t('macOS uyku engeli açık')}>
          <Coffee /> {t('uyanık')}
        </span>
      )}
      {project && st && (
        <>
          <span className="sb-sep" />
          <span>{project.name}</span>
          {(['manager', 'developer', 'auditor'] as const).filter((r) => r !== 'auditor' || project.settings.auditor).map((r) => {
            const a = st.agents[r];
            const cfg = project.settings.agents[r];
            return (
              <span key={r} className="sb-agent">
                <span className="sb-sep" />
                <StateDot state={a.state} />
                <b className={`sb-role role-${r}`}>{r === 'manager' ? t('Yönetici') : r === 'developer' ? t('Yazılımcı') : t('Denetçi')}</b>
                <span className="sb-model">
                  {cfg.adapter === 'claude' ? 'Claude' : cfg.adapter === 'codex' ? 'Codex' : cfg.adapter} {cfg.model ?? t('varsayılan')}
                </span>
                <span>· {STATE_LABEL[a.state]}</span>
                {a.context?.percent != null && <span>· {a.context.percent}%</span>}
              </span>
            );
          })}
          <span className="sb-sep" />
          {st.subagents.some((x) => x.status === 'running') && <span className="with-icon"><Workflow /> {t('{n} subagent', { n: st.subagents.filter((x) => x.status === 'running').length })}</span>}
          {st.runtime.pendingForManager > 0 && <span className="with-icon" title={t('Yöneticiyi bekleyen mesaj')}><Mail /> {st.runtime.pendingForManager}</span>}
          <span className="spacer" />
          {s?.fullAuto && <span className="sb-auto">{t('TAM OTOMATİK')}</span>}
          <span>{s?.autopilot ? t('otopilot') : t('otopilot kapalı')}</span>
          {hb != null && (
            <span className="with-icon" title={t('Sonraki heartbeat')}>
              <HeartPulse /> {Math.floor(hb / 60)}:{String(hb % 60).padStart(2, '0')}
            </span>
          )}
          <span className="with-icon" title={t('Otomatik uyandırma / sigorta')}>
            <Repeat /> {st.runtime.autoWakes}/{s?.maxAutoWakes ? s.maxAutoWakes : '∞'}
          </span>
        </>
      )}
    </footer>
  );
}
