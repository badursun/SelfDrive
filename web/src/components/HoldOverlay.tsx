import { useEffect, useState } from 'react';
import { Eye, Loader2, Pause, Play, Square } from 'lucide-react';
import type { AgentStatus, Project, Role } from '../../../server/types.ts';
import { api } from '../api.ts';
import { StateDot } from './bits.tsx';
import { useAlert } from './ui.tsx';

const ROLE_TR: Record<Role, string> = { manager: 'Yönetici', developer: 'Yazılımcı', auditor: 'Denetçi' };

function since(t: number) {
  const m = Math.round((Date.now() - t) / 60_000);
  return m < 1 ? 'az önce' : m < 60 ? `${m} dk` : `${Math.floor(m / 60)} sa ${m % 60} dk`;
}

/** Covers the project while it is paused (or pausing); "Göz at" shrinks it to a pill so the screen can be read. */
export function HoldOverlay({ project, agents }: { project: Project; agents: Record<Role, AgentStatus> }) {
  const alert = useAlert();
  const [peek, setPeek] = useState(false);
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
      alert('Olmadı', e.message);
    } finally {
      setBusy(false);
    }
  };
  const pausing = h.state === 'pausing';
  const roles = (['manager', 'developer', 'auditor'] as Role[]).filter((r) => r !== 'auditor' || project.settings.auditor);

  if (peek)
    return (
      <div className="hold-pill">
        {pausing ? <Loader2 className="spin" /> : <Pause />}
        <span>
          {h.reason === 'limit' ? 'Limit doldu' : pausing ? 'Duraklatılıyor…' : `Duraklatıldı · ${since(h.since)}`}
          {h.resumeAt ? ` · ${new Date(h.resumeAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}'de devam` : ''}
        </span>
        <button className="primary with-icon" disabled={busy} onClick={() => call('unhold')}>
          <Play /> Devam et
        </button>
        <button className="ghost" onClick={() => setPeek(false)}>
          Büyüt
        </button>
      </div>
    );

  return (
    <div className="hold-overlay">
      <div className="hold-box">
        <div className={`hold-icon ${pausing ? 'pausing' : ''}`}>{pausing ? <Loader2 className="spin" /> : <Pause />}</div>
        <h2>{h.reason === 'limit' ? 'Kullanım limiti doldu' : h.reason === 'memory' ? 'Bellek baskısı: duraklatıldı' : pausing ? 'Duraklatılıyor…' : 'Duraklatıldı'}</h2>
        {h.note && <p className="hold-note">{h.note}</p>}
        {h.resumeAt && (
          <p className="small">
            Otomatik devam: <b>{new Date(h.resumeAt).toLocaleString('tr-TR', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</b>
          </p>
        )}
        <p className="muted">
          {pausing
            ? 'Çalışan ajanlar elindeki işi güvenli bir noktaya getirip duruyor. Yeni iş başlamıyor; ajanlar arası mesajlar, uyandırmalar ve heartbeat bekletiliyor.'
            : `${since(h.since)} önce duraklatıldı. Hiçbir şey ilerlemiyor; ajanlar arası mesajlar bekletiliyor ve devam edince teslim edilecek.`}
        </p>
        <ul className="hold-agents">
          {roles.map((r) => (
            <li key={r}>
              <StateDot state={agents[r].state} />
              <b>{ROLE_TR[r]}</b>
              <span className="muted">{agents[r].activity || (agents[r].state === 'stopped' ? 'kapalı' : 'boşta')}</span>
            </li>
          ))}
        </ul>
        <div className="hold-actions">
          {pausing && (
            <button className="with-icon" disabled={busy} onClick={() => call('hold', { force: true })} title="Güvenli noktayı beklemeden çalışan turları keser">
              <Square /> Hemen durdur
            </button>
          )}
          <button className="ghost with-icon" onClick={() => setPeek(true)} title="Ekranı görmek için küçült">
            <Eye /> Göz at
          </button>
          <button className="primary big with-icon" disabled={busy} onClick={() => call('unhold')}>
            <Play /> Devam et
          </button>
        </div>
        <p className="muted small">Duraklatılmışken ajanlara kendin yazarsan mesajın yine iletilir.</p>
      </div>
    </div>
  );
}
