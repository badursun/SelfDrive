import { useEffect, useState } from 'react';
import logo from '../assets/self-drive-logo.png';
import { CREDITS } from '../credits.ts';
import { t, tx } from '../i18n.tsx';

/** Start-up screen: logo, a short progress bar, a small credits line; fades out after ~1.6 s. */
export function Splash() {
  // switching machines reloads the page; no splash for that
  const [phase, setPhase] = useState<'show' | 'fade' | 'gone'>(() => {
    const skip = sessionStorage.getItem('selfdrive.skipSplash');
    sessionStorage.removeItem('selfdrive.skipSplash');
    return skip ? 'gone' : 'show';
  });
  useEffect(() => {
    if (phase === 'gone') return;
    const a = setTimeout(() => setPhase('fade'), 1600);
    const b = setTimeout(() => setPhase('gone'), 2100);
    return () => (clearTimeout(a), clearTimeout(b));
  }, []);
  if (phase === 'gone') return null;
  return (
    <div className={`splash ${phase === 'fade' ? 'out' : ''}`} onClick={() => setPhase('fade')} role="status" aria-label={t('SelfDrive yükleniyor')}>
      <div className="splash-center">
        <img src={logo} alt="SelfDrive" className="splash-logo" draggable={false} />
        <div className="splash-bar">
          <div />
        </div>
      </div>
      <div className="splash-credits">
        {CREDITS.repo && (
          <a href={CREDITS.repo} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
            {CREDITS.repo.replace(/^https?:\/\//, '')}
          </a>
        )}
        <span>{tx('crafted by <b>{author}</b>', { author: CREDITS.author })}</span>
      </div>
    </div>
  );
}
