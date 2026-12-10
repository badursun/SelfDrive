import { useEffect, useState } from 'react';
import { Eye, Loader2, Pause, Play, Square } from 'lucide-react';
import type { AgentStatus, Project, Role } from '../../../server/types.ts';
import { api } from '../api.ts';
import { StateDot } from './bits.tsx';
import { useAlert } from './ui.tsx';
import { fmtDateTime, t, tx } from '../i18n.tsx';

const ROLE_TR: Record<Role, string> = { manager: t('Yönetici'), developer: t('Yazılımcı'), auditor: t('Denetçi') };

function since(ts: number) {
  const m = Math.round((Date.now() - ts) / 60_000);
  return m < 1 ? t('az önce') : m < 60 ? t('{n} dk', { n: m }) : t('{h} sa {min} dk', { h: Math.floor(m / 60), min: m % 60 });
}

/** Covers the project while it is paused (or pausing); "Göz at" shrinks it to a pill so the screen can be read. */
export function HoldOverlay({ project, agents, onPeek }: { project: Project; agents: Record<Role, AgentStatus>; onPeek: () => void }) {
  const alert = useAlert();
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((x) => x + 1), 30_000);
    return () => clearInterval(id);
  }, []);
  const h = project.hold!;
  const call = async (path: string, body?: unknown) => {
    setBusy(true);
    try {
      await api('POST', `/projects/${project.id}/${path}`, body);
    } catch (e: any) {
      alert(t('Olmadı'), e.message);
    } finally {
      setBusy(false);
    }
  };
  const pausing = h.state === 'pausing';
  const roles = (['manager', 'developer', 'auditor'] as Role[]).filter((r) => r !== 'auditor' || project.settings.auditor);
  const held = roles.reduce((n, r) => n + (agents[r]?.queue ?? 0), 0);

  return (
    <div className="hold-overlay">
      <div className="hold-box">
        <div className={`hold-icon ${pausing ? 'pausing' : ''}`}>{pausing ? <Loader2 className="spin" /> : <Pause />}</div>
        <h2>{h.reason === 'limit' ? t('Kullanım limiti doldu') : h.reason === 'memory' ? t('Bellek baskısı: duraklatıldı') : pausing ? t('Duraklatılıyor…') : t('Duraklatıldı')}</h2>
        {h.note && <p className="hold-note">{h.note}</p>}
        {h.resumeAt && (
          <p className="small">
            {tx('Otomatik devam: <b>{time}</b>', { time: fmtDateTime(h.resumeAt, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) })}
          </p>
        )}
        <p className="muted">
          {pausing
            ? t('Çalışan ajanlar elindeki işi güvenli bir noktaya getirip duruyor. Yeni iş başlamıyor; ajanlar arası mesajlar, uyandırmalar ve heartbeat bekletiliyor.')
            : t('{ago} önce duraklatıldı. Hiçbir şey ilerlemiyor; ajanlar arası mesajlar bekletiliyor ve devam edince teslim edilecek.', { ago: since(h.since) })}
        </p>
        {held > 0 && !pausing && (
          <p className="hold-held">
            {t('Ajanların {n} mesajı teslim edilmeyi bekliyor (alıcı: {list}). Devam edince hepsi gider.', {
              n: held,
              list: roles
                .filter((r) => agents[r].queue > 0)
                .map((r) => `${ROLE_TR[r]} ${agents[r].queue}`)
                .join(', '),
            })}
          </p>
        )}
        <ul className="hold-agents">
          {roles.map((r) => (
            <li key={r}>
              <StateDot state={agents[r].state} />
              <b>{ROLE_TR[r]}</b>
              <span className="muted">{agents[r].activity || (agents[r].state === 'stopped' ? t('kapalı') : t('boşta'))}</span>
            </li>
          ))}
        </ul>
        <div className="hold-actions">
          {pausing && (
            <button className="with-icon" disabled={busy} onClick={() => call('hold', { force: true })} title={t('Güvenli noktayı beklemeden çalışan turları keser')}>
              <Square /> {t('Hemen durdur')}
            </button>
          )}
          <button className="ghost with-icon" onClick={onPeek} title={t('Ekranı görmek için küçült')}>
            <Eye /> {t('Göz at')}
          </button>
          <button className="primary big with-icon" disabled={busy} onClick={() => call('unhold')}>
            <Play /> {t('Devam et')}
          </button>
        </div>
        <p className="muted small">{t('Duraklatılmışken ajanlara kendin yazarsan mesajın yine iletilir.')}</p>
      </div>
    </div>
  );
}
