import { useEffect, useRef } from 'react';
import { useStore } from '../store.ts';
import { t } from '../i18n.tsx';
import { wonk } from './sound.ts';
import './retro.css';

const AVATAR = 'https://github.com/badursun.png?size=200';
const REPO = 'https://github.com/badursun/SelfDrive';

/** Click the picture: "wonk". Three quick clicks: the 1998 desktop. */
function useTripleClick(onTriple: () => void) {
  const hits = useRef<number[]>([]);
  return () => {
    wonk();
    const now = Date.now();
    hits.current = [...hits.current.filter((x) => now - x < 1200), now];
    if (hits.current.length >= 3) {
      hits.current = [];
      setTimeout(onTriple, 350);
    }
  };
}

/** The About box itself (used centred over the app, and as a window on the retro desktop). */
export function AboutBody({ onClose, onRetro }: { onClose: () => void; onRetro?: () => void }) {
  const version = useStore((s) => s.release?.current.version);
  const click = useTripleClick(() => onRetro?.());
  return (
    <div className="r98-about">
      <div className="r98-about-main">
        <button className="r98-about-pic" onClick={click} title={t('Bana tıkla')}>
          <img src={AVATAR} alt="badursun" draggable={false} />
        </button>
        <div className="r98-about-text">
          <div className="r98-about-name">SelfDrive {version ? `v${version}` : ''}</div>
          <p>{t('Yapay zekâ kodlama ajanlarını bir proje ekibi gibi çalıştırır: yönetici planlar, yazılımcı yazar, denetçi doğrular.')}</p>
          <p>
            {t('Yazan')}: <b>Anthony Burak Dursun</b>
          </p>
          <p>
            <a href={REPO} target="_blank" rel="noreferrer">
              github.com/badursun/SelfDrive
            </a>
          </p>
          <p className="r98-dim">{t('Bu yazılım kahve ve inatla yapıldı.')}</p>
        </div>
      </div>
      <div className="r98-about-actions">
        <button className="r98-btn" autoFocus onClick={onClose}>
          {t('Tamam')}
        </button>
      </div>
    </div>
  );
}

/** Centred over the normal app, in the old About-box style. */
export function AboutDialog({ onClose, onRetro }: { onClose: () => void; onRetro: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return (
    <div className="r98-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="r98 r98-window r98-about-win" role="dialog" aria-label={t('SelfDrive hakkında')}>
        <div className="r98-title">
          <span className="r98-title-text">{t('SelfDrive hakkında')}</span>
          <button className="r98-tbtn" onClick={onClose} aria-label={t('Kapat')}>
            <span className="r98-glyph-close" />
          </button>
        </div>
        <AboutBody onClose={onClose} onRetro={onRetro} />
      </div>
    </div>
  );
}
