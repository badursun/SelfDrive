import { CheckCircle2, CircleAlert, Eye, ShieldQuestion } from 'lucide-react';
import type { GlobalSettings } from '../../../server/types.ts';
import { api } from '../api.ts';
import { useStore } from '../store.ts';
import { timeOf } from './bits.tsx';

const MOOD_TR = { sleep: 'uyuyor (kapalı)', ok: 'her şey yolunda', watch: 'bir şeyi izliyor', alert: 'dikkat istiyor', act: 'az önce bir şey yaptı' } as const;

/** The little guard at the bottom of the right bar: its face shows the watchdog's mood. */
export function WatchdogBuddy({ active, onClick }: { active: boolean; onClick: () => void }) {
  const w = useStore((s) => s.watchdog);
  const mood = w?.mood ?? 'ok';
  const worst = w?.checks.find((c) => c.level === 'alert') ?? w?.checks.find((c) => c.level === 'watch');
  return (
    <button className={`buddy mood-${mood} ${active ? 'active' : ''}`} onClick={onClick} title={`Bekçi: ${MOOD_TR[mood]}${worst ? ` — ${worst.label}: ${worst.detail}` : ''}`} aria-label="Bekçi">
      <svg viewBox="0 0 32 36" width="26" height="30" aria-hidden>
        {/* cap */}
        <path className="b-cap" d="M7 11 Q16 2 25 11 L26 13 L6 13 Z" />
        <rect className="b-cap" x="4" y="12" width="24" height="2.4" rx="1.2" />
        <circle className="b-badge" cx="16" cy="8.6" r="1.6" />
        {/* head */}
        <circle className="b-head" cx="16" cy="22" r="9.5" />
        {/* eyes */}
        <g className="b-eyes">
          {mood === 'sleep' ? (
            <>
              <path d="M10.5 21 q2 1.6 4 0" className="b-closed" />
              <path d="M17.5 21 q2 1.6 4 0" className="b-closed" />
            </>
          ) : (
            <>
              <circle className="b-eye" cx="12.5" cy="21" r="1.5" />
              <circle className="b-eye" cx="19.5" cy="21" r="1.5" />
            </>
          )}
        </g>
        {/* mouth */}
        {mood === 'alert' ? <ellipse className="b-mouth-o" cx="16" cy="26.4" rx="1.4" ry="1.6" /> : <path className="b-mouth" d={mood === 'watch' ? 'M13.5 26.5 h5' : 'M13 25.6 q3 2.4 6 0'} />}
        {mood === 'alert' && <text x="26" y="9" className="b-bang">!</text>}
        {mood === 'sleep' && <text x="24" y="8" className="b-zzz">z</text>}
      </svg>
    </button>
  );
}

const LEVEL_ICON = { ok: CheckCircle2, watch: Eye, alert: CircleAlert } as const;

/** Right panel: what the watchdog checks, what it did, and its thresholds. */
export function WatchdogPanel() {
  const w = useStore((s) => s.watchdog);
  const g = useStore((s) => s.global);
  const cfg = g?.settings.watchdog;
  const save = (patch: Partial<GlobalSettings['watchdog']>) => cfg && api('PUT', '/global', { watchdog: { ...cfg, ...patch } });
  return (
    <div className="side-panel watchdog-panel">
      <div className="sp-head">
        <ShieldQuestion />
        <b>Bekçi</b>
        <span className="muted small">{w ? MOOD_TR[w.mood] : '…'}</span>
      </div>
      <div className="sp-note muted small">
        Sen yokken işlerin sessizce takılmaması için 20 saniyede bir bakar: uzun süren komutlar, bellek baskısı, kullanım limitleri ve senden bekleyen
        kararlar.
      </div>
      <div className="sp-list">
        {w?.checks.map((c) => {
          const Icon = LEVEL_ICON[c.level];
          return (
            <div key={c.id} className={`wd-check lvl-${c.level}`}>
              <Icon />
              <div>
                <b>{c.label}</b>
                <div className="small">{c.detail}</div>
              </div>
            </div>
          );
        })}
        <div className="wd-sub">Yaptıkları</div>
        {!w?.actions.length && <div className="muted small">Henüz bir şeye karışmadı.</div>}
        {w?.actions.slice(0, 25).map((a, i) => (
          <div key={i} className="wd-act small">
            <span className="muted">{timeOf(a.ts)}</span> {a.text}
          </div>
        ))}
        {cfg && (
          <>
            <div className="wd-sub">Ayarlar</div>
            <label className="check small">
              <input type="checkbox" checked={cfg.enabled} onChange={(e) => save({ enabled: e.target.checked })} /> Bekçi açık
            </label>
            <div className="wd-grid small">
              <span>Ajana sor</span>
              <input type="number" min={5} max={240} value={cfg.toolWarnMin} onChange={(e) => save({ toolWarnMin: Number(e.target.value) || 20 })} />
              <span>dk</span>
              <span>Sana sor</span>
              <input type="number" min={10} max={480} value={cfg.toolAlertMin} onChange={(e) => save({ toolAlertMin: Number(e.target.value) || 45 })} />
              <span>dk</span>
              <span>Turu kes (tam otomatik)</span>
              <input type="number" min={0} max={720} value={cfg.autoKillMin} onChange={(e) => save({ autoKillMin: Number(e.target.value) || 0 })} />
              <span>dk · 0 = asla</span>
            </div>
            <label className="check small">
              <input type="checkbox" checked={cfg.memoryPause} onChange={(e) => save({ memoryPause: e.target.checked })} /> Bellek baskısı kritikse projeleri
              duraklat, normale dönünce devam ettir
            </label>
          </>
        )}
      </div>
    </div>
  );
}
