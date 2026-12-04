import { useEffect, useState } from 'react';

/** Colour themes and text size, per browser (html[data-theme], html[data-fs]); see the theme blocks in styles.css. */
export const THEMES = [
  { id: 'dark', name: 'Koyu', hint: 'Varsayılan (VS Code Dark Modern)', swatch: ['#1f1f1f', '#181818', '#4daafc'] },
  { id: 'midnight', name: 'Gece mavisi', hint: 'Lacivert tonlar, yumuşak metin', swatch: ['#111827', '#0b1220', '#4daafc'] },
  { id: 'warm', name: 'Sıcak / sepya', hint: 'Mavi ışığı az; uzun oturumlar ve gece için', swatch: ['#221d18', '#1b1713', '#e0a050'] },
  { id: 'nord', name: 'Nord', hint: 'Soğuk, düşük kontrastlı pastel', swatch: ['#2e3440', '#272c36', '#88c0d0'] },
  { id: 'contrast', name: 'Yüksek kontrast', hint: 'Siyah zemin, beyaz metin, belirgin çizgiler', swatch: ['#000000', '#000000', '#3fb6ff'] },
  { id: 'light', name: 'Açık', hint: 'Aydınlık ortam için', swatch: ['#f4f4f5', '#ebebed', '#0a66c2'] },
] as const;
export type ThemeId = (typeof THEMES)[number]['id'];

const apply = (theme: string, fs: string) => {
  const h = document.documentElement;
  if (theme === 'dark') h.removeAttribute('data-theme');
  else h.setAttribute('data-theme', theme);
  if (fs === '13') h.removeAttribute('data-fs');
  else h.setAttribute('data-fs', fs);
};
export function initTheme() {
  apply(localStorage.getItem('selfdrive.theme') ?? 'dark', localStorage.getItem('selfdrive.fs') ?? '13');
}
export function useTheme(): { theme: string; fs: string; setTheme: (t: string) => void; setFs: (f: string) => void } {
  const [theme, setT] = useState(() => localStorage.getItem('selfdrive.theme') ?? 'dark');
  const [fs, setF] = useState(() => localStorage.getItem('selfdrive.fs') ?? '13');
  useEffect(() => apply(theme, fs), [theme, fs]);
  return {
    theme,
    fs,
    setTheme: (t) => (localStorage.setItem('selfdrive.theme', t), setT(t)),
    setFs: (f) => (localStorage.setItem('selfdrive.fs', f), setF(f)),
  };
}
