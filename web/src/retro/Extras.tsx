import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Project } from '../../../server/types.ts';
import { useStore } from '../store.ts';
import { t } from '../i18n.tsx';

/* ---------------- context menu ---------------- */

export interface MenuItem {
  label?: string;
  onClick?: () => void;
  disabled?: boolean;
  bold?: boolean;
  sep?: boolean;
}

export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useEffect(() => {
    // keep it on screen
    const r = ref.current?.getBoundingClientRect();
    if (r) setPos({ x: Math.min(x, innerWidth - r.width - 4), y: Math.min(y, innerHeight - r.height - 4) });
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('mousedown', away, true);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('mousedown', away, true);
      window.removeEventListener('keydown', key);
    };
  }, [x, y]);
  return (
    <div ref={ref} className="r98-window r98-ctx" style={{ left: pos.x, top: pos.y }} role="menu" onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) =>
        it.sep ? (
          <div key={i} className="r98-menu-sep" />
        ) : (
          <button
            key={i}
            role="menuitem"
            className={`r98-ctx-item ${it.bold ? 'bold' : ''}`}
            disabled={it.disabled}
            onClick={() => {
              onClose();
              it.onClick?.();
            }}
          >
            {it.label}
          </button>
        ),
      )}
    </div>
  );
}

/* ---------------- wallpaper ---------------- */

export type Fit = 'center' | 'tile' | 'stretch';
export interface Wallpaper {
  pattern: string;
  color: string;
  image: string | null;
  fit: Fit;
}
const KEY = 'selfdrive.r98.wallpaper';
export const DEFAULT_WALL: Wallpaper = { pattern: 'none', color: '#008080', image: null, fit: 'stretch' };

export const PATTERNS: { id: string; label: string; css: string }[] = [
  { id: 'none', label: t('(Yok)'), css: 'none' },
  { id: 'clouds', label: t('Bulutlar'), css: 'radial-gradient(circle at 60px 70px, #fff 22px, transparent 23px) 0 0 / 480px 320px, radial-gradient(circle at 86px 58px, #fff 28px, transparent 29px) 0 0 / 480px 320px, radial-gradient(circle at 118px 66px, #fff 24px, transparent 25px) 0 0 / 480px 320px, radial-gradient(circle at 142px 74px, #fff 18px, transparent 19px) 0 0 / 480px 320px, radial-gradient(ellipse 60px 16px at 100px 82px, #fff 98%, transparent) 0 0 / 480px 320px, radial-gradient(circle at 330px 170px, #fff 22px, transparent 23px) 0 0 / 480px 320px, radial-gradient(circle at 356px 158px, #fff 28px, transparent 29px) 0 0 / 480px 320px, radial-gradient(circle at 388px 166px, #fff 24px, transparent 25px) 0 0 / 480px 320px, radial-gradient(circle at 412px 174px, #fff 18px, transparent 19px) 0 0 / 480px 320px, radial-gradient(ellipse 60px 16px at 370px 182px, #fff 98%, transparent) 0 0 / 480px 320px, radial-gradient(circle at 170px 250px, #fff 22px, transparent 23px) 0 0 / 480px 320px, radial-gradient(circle at 196px 238px, #fff 28px, transparent 29px) 0 0 / 480px 320px, radial-gradient(circle at 228px 246px, #fff 24px, transparent 25px) 0 0 / 480px 320px, radial-gradient(circle at 252px 254px, #fff 18px, transparent 19px) 0 0 / 480px 320px, radial-gradient(ellipse 60px 16px at 210px 262px, #fff 98%, transparent) 0 0 / 480px 320px, linear-gradient(#2f62a8, #9cc4ee)' },
  { id: 'checker', label: t('Kareli'), css: 'repeating-conic-gradient(rgba(0,0,0,0.18) 0% 25%, transparent 0% 50%) 0 0 / 16px 16px' },
  { id: 'bricks', label: t('Tuğla'), css: 'linear-gradient(rgba(0,0,0,0.25) 2px, transparent 2px) 0 0 / 32px 16px, linear-gradient(90deg, rgba(0,0,0,0.25) 2px, transparent 2px) 0 0 / 32px 32px, linear-gradient(90deg, rgba(0,0,0,0.25) 2px, transparent 2px) 16px 16px / 32px 32px' },
  { id: 'dots', label: t('Benekler'), css: 'radial-gradient(rgba(255,255,255,0.35) 1.5px, transparent 2px) 0 0 / 12px 12px' },
  { id: 'waves', label: t('Dalgalar'), css: 'repeating-radial-gradient(circle at 0 100%, transparent 0 14px, rgba(255,255,255,0.18) 14px 16px)' },
  { id: 'sunset', label: t('Gün batımı'), css: 'linear-gradient(#1b1f5c, #7a2c6b 45%, #f08a3c 80%, #ffd36b)' },
];
export const COLORS = ['#008080', '#000080', '#3a6ea5', '#008000', '#800000', '#800080', '#808080', '#000000'];

export function loadWall(): Wallpaper {
  try {
    return { ...DEFAULT_WALL, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return DEFAULT_WALL;
  }
}
export function saveWall(w: Wallpaper): string | null {
  try {
    localStorage.setItem(KEY, JSON.stringify(w));
    return null;
  } catch {
    return t('Resim çok büyük, saklanamadı. Daha küçük bir resim seç.');
  }
}
export function wallStyle(w: Wallpaper): CSSProperties {
  if (w.image) {
    const size = w.fit === 'stretch' ? '100% 100%' : 'auto';
    return { backgroundColor: w.color, backgroundImage: `url(${w.image})`, backgroundRepeat: w.fit === 'tile' ? 'repeat' : 'no-repeat', backgroundPosition: 'center', backgroundSize: size };
  }
  const p = PATTERNS.find((x) => x.id === w.pattern);
  return { background: p && p.css !== 'none' ? `${p.css}, ${w.color}` : w.color };
}

/** Display properties: pattern or own picture, how it sits, the colour behind it. */
export function DisplayProps({ wall, onApply, onClose }: { wall: Wallpaper; onApply: (w: Wallpaper) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<Wallpaper>(wall);
  const [err, setErr] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const apply = () => {
    const e = saveWall(draft);
    setErr(e);
    if (!e) onApply(draft);
    return !e;
  };
  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith('image/')) return setErr(t('Bu bir resim dosyası değil.'));
    if (f.size > 3 * 1024 * 1024) return setErr(t('Resim çok büyük, saklanamadı. Daha küçük bir resim seç.'));
    const r = new FileReader();
    r.onload = () => (setErr(null), setDraft((d) => ({ ...d, image: String(r.result) })));
    r.readAsDataURL(f);
  };
  return (
    <div className="r98-display">
      <div className="r98-monitor">
        <div className="r98-monitor-screen" style={wallStyle(draft)} />
        <div className="r98-monitor-base" />
      </div>
      <div className="r98-display-row">
        <fieldset className="r98-group grow">
          <legend>{t('Duvar kağıdı')}</legend>
          <div className="r98-sunken r98-list r98-wall-list">
            {draft.image && (
              <button className="r98-li sel" onClick={() => {}}>
                {t('(Kendi resmin)')}
              </button>
            )}
            {PATTERNS.map((p) => (
              <button key={p.id} className={`r98-li ${!draft.image && draft.pattern === p.id ? 'sel' : ''}`} onClick={() => setDraft((d) => ({ ...d, pattern: p.id, image: null }))}>
                {p.label}
              </button>
            ))}
          </div>
          <div className="r98-display-tools">
            <button className="r98-btn" onClick={() => file.current?.click()}>
              {t('Gözat…')}
            </button>
            <input ref={file} type="file" accept="image/*" hidden onChange={(e) => pick(e.target.files?.[0])} />
            <label>
              {t('Görüntü')}:{' '}
              <select className="r98-select" value={draft.fit} disabled={!draft.image} onChange={(e) => setDraft((d) => ({ ...d, fit: e.target.value as Fit }))}>
                <option value="center">{t('Ortala')}</option>
                <option value="tile">{t('Döşe')}</option>
                <option value="stretch">{t('Uzat')}</option>
              </select>
            </label>
          </div>
        </fieldset>
        <fieldset className="r98-group">
          <legend>{t('Renk')}</legend>
          <div className="r98-swatches">
            {COLORS.map((c) => (
              <button key={c} className={`r98-swatch ${draft.color === c ? 'sel' : ''}`} style={{ background: c }} onClick={() => setDraft((d) => ({ ...d, color: c }))} aria-label={c} />
            ))}
          </div>
        </fieldset>
      </div>
      {err && <div className="r98-err">{err}</div>}
      <div className="r98-actions">
        <button className="r98-btn" onClick={() => setDraft(DEFAULT_WALL)}>
          {t('Varsayılan')}
        </button>
        <span className="spacer" />
        <button className="r98-btn" onClick={() => apply() && onClose()}>
          {t('Tamam')}
        </button>
        <button className="r98-btn" onClick={onClose}>
          {t('İptal')}
        </button>
        <button className="r98-btn" onClick={apply}>
          {t('Uygula')}
        </button>
      </div>
    </div>
  );
}

/* ---------------- Run… ---------------- */

export function RunDialog({ projects, onRun, onClose }: { projects: Project[]; onRun: (cmd: string) => string | null; onClose: () => void }) {
  const [v, setV] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const go = () => {
    const e = onRun(v.trim());
    if (e) setErr(e);
    else onClose();
  };
  return (
    <div className="r98-pad r98-run">
      <p>{t('Açmak istediğin projenin adını ya da bir komut yaz (kanban, bilgisayarım, görünüm, hakkında, amp).')}</p>
      <label className="r98-run-row">
        {t('Aç')}:
        <input
          className="r98-sunken r98-input"
          list="r98-run-list"
          autoFocus
          value={v}
          onChange={(e) => (setV(e.target.value), setErr(null))}
          onKeyDown={(e) => e.key === 'Enter' && go()}
        />
        <datalist id="r98-run-list">
          {projects.map((p) => (
            <option key={p.id} value={p.name} />
          ))}
        </datalist>
      </label>
      {err && <div className="r98-err">{err}</div>}
      <div className="r98-actions">
        <span className="spacer" />
        <button className="r98-btn" disabled={!v.trim()} onClick={go}>
          {t('Tamam')}
        </button>
        <button className="r98-btn" onClick={onClose}>
          {t('İptal')}
        </button>
      </div>
    </div>
  );
}

/* ---------------- Shut down… ---------------- */

export function ShutdownDialog({ onExit, onRestart, onClose }: { onExit: () => void; onRestart: () => void; onClose: () => void }) {
  const [v, setV] = useState<'exit' | 'restart'>('exit');
  return (
    <div className="r98-pad r98-shutdown">
      <p>{t('Ne yapmak istiyorsun?')}</p>
      <label className="r98-radio">
        <input type="radio" checked={v === 'exit'} onChange={() => setV('exit')} /> {t('Normal görünüme dön')}
      </label>
      <label className="r98-radio">
        <input type="radio" checked={v === 'restart'} onChange={() => setV('restart')} /> {t('Yeniden başlat (pencereleri kapat)')}
      </label>
      <div className="r98-actions">
        <span className="spacer" />
        <button className="r98-btn" autoFocus onClick={() => (v === 'exit' ? onExit() : onRestart())}>
          {t('Tamam')}
        </button>
        <button className="r98-btn" onClick={onClose}>
          {t('İptal')}
        </button>
      </div>
    </div>
  );
}

/* ---------------- project properties ---------------- */

const STATUS: [string, string][] = [
  ['backlog', 'Backlog'],
  ['todo', t('Yapılacak')],
  ['in_progress', t('Yapılıyor')],
  ['review', t('İncelemede')],
  ['blocked', t('Engelli')],
  ['done', t('Bitti')],
];

export function ProjectProps({ project, onClose }: { project?: Project; onClose: () => void }) {
  const st = useStore((s) => (project ? s.byId[project.id] : undefined));
  if (!project) return <div className="r98-pad">{t('Proje bulunamadı.')}</div>;
  const tasks = st?.tasks ?? [];
  return (
    <div className="r98-pad r98-props">
      <fieldset className="r98-group">
        <legend>{t('Genel')}</legend>
        <div className="r98-kv">
          <span>{t('Ad')}:</span>
          <b>{project.name}</b>
          <span>{t('Konum')}:</span>
          <span className="r98-sel-text">{project.path}</span>
          <span>{t('Otopilot')}:</span>
          <span>{project.running ? t('açık') : t('kapalı')}</span>
          <span>{t('Bekleyen soru')}:</span>
          <span>{st?.attention.length ?? 0}</span>
        </div>
      </fieldset>
      <fieldset className="r98-group">
        <legend>{t('Görevler')}</legend>
        <div className="r98-kv">
          {STATUS.map(([k, label]) => [<span key={`${k}l`}>{label}:</span>, <span key={k}>{tasks.filter((x) => x.status === k).length}</span>])}
        </div>
      </fieldset>
      <div className="r98-actions">
        <span className="spacer" />
        <button className="r98-btn" autoFocus onClick={onClose}>
          {t('Tamam')}
        </button>
      </div>
    </div>
  );
}
