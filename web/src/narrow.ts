import { useEffect, useState } from 'react';

/** Phone / narrow window: the project view switches to tabs, the sidebar to a drawer. */
export const NARROW = '(max-width: 860px)';
export function useNarrow() {
  const [n, setN] = useState(() => window.matchMedia(NARROW).matches);
  useEffect(() => {
    const m = window.matchMedia(NARROW);
    const f = () => setN(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return n;
}
