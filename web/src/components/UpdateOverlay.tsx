import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
import { useStore } from '../store.ts';
import { t } from '../i18n.tsx';

const TITLE = { pausing: t('Güvenli güncelleme: duraklatılıyor'), restarting: t('SelfDrive yeniden başlatılıyor'), resuming: t('Ajanlar geri açılıyor') } as const;

/** Full-window progress while a safe restart runs; a short "done" note afterwards. */
export function UpdateOverlay({ online }: { online: boolean }) {
  const u = useStore((s) => s.update);
  const [done, setDone] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  useEffect(() => {
    if (u?.phase === 'restarting') setLost(true);
    // Only right after the update: the server keeps the last state, and every new page load receives it.
    if (u?.phase === 'idle' && u.done && u.since && Date.now() - u.since < 60_000) {
      setLost(false);
      setDone(u.detail);
      const timer = setTimeout(() => setDone(null), 7000);
      return () => clearTimeout(timer);
    }
  }, [u?.phase, u?.detail]);
  // The connection drops while the daemon restarts: keep showing progress until it is back.
  const phase = u && u.phase !== 'idle' ? u.phase : lost && !online ? 'restarting' : null;

  if (!phase)
    return done ? (
      <div className="update-toast">
        <CheckCircle2 /> {done}
      </div>
    ) : null;
  return (
    <div className="update-overlay">
      <div className="update-box">
        {phase === 'restarting' ? <RefreshCw className="spin" /> : <Loader2 className="spin" />}
        <h3>{TITLE[phase]}</h3>
        <p className="muted">{phase === 'restarting' ? t('Birkaç saniye sürer; bağlantı geri gelince ajanlar kaldıkları yerden açılır.') : u?.detail}</p>
        {u?.waiting?.length ? <p className="small">{t('Bekleniyor: {list}', { list: u.waiting.join(', ') })}</p> : null}
      </div>
    </div>
  );
}
