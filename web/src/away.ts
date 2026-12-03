import { useEffect, useRef, useState } from 'react';

const KEY = 'selfdrive.lastInteraction';
/** Gone longer than this counts as "away". */
const AWAY_MS = 10 * 60_000;

/**
 * When did the user last use SelfDrive before their current visit? Tracks keyboard/mouse activity and tab visibility
 * (survives reloads via localStorage); after a gap of 10+ minutes, `since` is the moment they left and `banner` is on.
 */
export function useAway(): { since: number | null; banner: boolean; dismiss: () => void } {
  const [since, setSince] = useState<number | null>(() => {
    const prev = Number(localStorage.getItem(KEY)) || 0;
    return prev && Date.now() - prev > AWAY_MS ? prev : null;
  });
  const [banner, setBanner] = useState(since != null);
  const last = useRef(Date.now());

  useEffect(() => {
    localStorage.setItem(KEY, String(Date.now()));
    let saved = Date.now();
    const touch = () => {
      if (document.hidden) return;
      const now = Date.now();
      if (now - last.current > AWAY_MS) {
        setSince(last.current);
        setBanner(true);
      }
      last.current = now;
      if (now - saved > 20_000) {
        saved = now;
        localStorage.setItem(KEY, String(now));
      }
    };
    const hide = () => {
      if (document.hidden) localStorage.setItem(KEY, String(last.current));
      else touch();
    };
    const ev = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const;
    ev.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    document.addEventListener('visibilitychange', hide);
    return () => {
      ev.forEach((e) => window.removeEventListener(e, touch));
      document.removeEventListener('visibilitychange', hide);
    };
  }, []);

  return { since, banner, dismiss: () => setBanner(false) };
}
