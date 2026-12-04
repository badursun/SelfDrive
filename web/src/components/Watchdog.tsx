import { useState } from 'react';
import { CheckCircle2, ChevronRight, CircleAlert, Eye } from 'lucide-react';
import type { GlobalSettings } from '../../../server/types.ts';
import { api } from '../api.ts';
import { useStore } from '../store.ts';
import { Modal, timeOf } from './bits.tsx';
import buttonImg from '../assets/denetci-button.png';
import fullImg from '../assets/denetci-full.png';

const MOOD_TR = { sleep: 'uyuyor (kapalı)', ok: 'her şey yolunda', watch: 'bir şeyi izliyor', alert: 'dikkat istiyor', act: 'az önce bir şey yaptı' } as const;
const MOOD_LINE = {
  sleep: 'Bekçi kapalı. Açınca 20 saniyede bir kontrol etmeye başlar.',
  ok: 'Her şey yolunda. Uzun süren komut, bellek sıkıntısı ya da limit sorunu yok.',
  watch: 'Bir şeyi izliyor; henüz müdahale gerektirmiyor.',
  alert: 'Senin bakman gereken bir şey var.',
  act: 'Az önce bir şeye müdahale etti; ne yaptığı aşağıda.',
} as const;

/** The guard's face at the bottom of the right bar; a coloured halo and dot show its mood. */
export function WatchdogBuddy({ active, onClick }: { active: boolean; onClick: () => void }) {
  const w = useStore((s) => s.watchdog);
  const mood = w?.mood ?? 'ok';
  const worst = w?.checks.find((c) => c.level === 'alert') ?? w?.checks.find((c) => c.level === 'watch');
  return (
    <button
      className={`buddy mood-${mood} ${active ? 'active' : ''}`}
      onClick={onClick}
      title={`Bekçi: ${MOOD_TR[mood]}${worst ? ` — ${worst.label}: ${worst.detail}` : ''}`}
      aria-label="Bekçi" data-m="Bekçi"
    >
      <img src={buttonImg} alt="" draggable={false} />
      <span className="buddy-dot" />
    </button>
  );
}

const LEVEL_ICON = { ok: CheckCircle2, watch: Eye, alert: CircleAlert } as const;

/** Bekçi as a modal: who it is and how it feels (top), what it checks (cards), what it did (timeline), its settings. */
export function WatchdogModal({ onClose }: { onClose: () => void }) {
  const w = useStore((s) => s.watchdog);
  const g = useStore((s) => s.global);
  const cfg = g?.settings.watchdog;
  const [showCfg, setShowCfg] = useState(false);
  const save = (patch: Partial<GlobalSettings['watchdog']>) => cfg && api('PUT', '/global', { watchdog: { ...cfg, ...patch } });
  const mood = w?.mood ?? 'ok';
  return (
    <Modal title="Bekçi" onClose={onClose} wide>
      <div className="wd-modal">
        <div className={`wd-hero mood-${mood}`}>
          <img src={fullImg} alt="Bekçi" className="wd-hero-img" draggable={false} />
          <div className="wd-hero-text">
            <div className="wd-mood">
              <span className="wd-mood-dot" /> {MOOD_TR[mood]}
              <span className="spacer" />
              {cfg && (
                <label className="wd-switch" title={cfg.enabled ? 'Bekçiyi kapat' : 'Bekçiyi aç'}>
                  <span className="small">{cfg.enabled ? 'Açık' : 'Kapalı'}</span>
                  <span className="sp-switch">
                    <input type="checkbox" checked={cfg.enabled} onChange={(e) => save({ enabled: e.target.checked })} />
                    <span className="sp-switch-ui" />
                  </span>
                </label>
              )}
            </div>
            <p>{MOOD_LINE[mood]}</p>
            <p className="muted small">
              Sen yokken işlerin sessizce takılmaması için 20 saniyede bir bakar: uzun süren komutlar, bellek baskısı, kullanım limitleri ve senden bekleyen
              kararlar.{w?.lastRun ? ` Son bakış ${timeOf(w.lastRun)}.` : ''}
            </p>
          </div>
        </div>

        <div className="wd-cards">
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
        </div>

        <div className="wd-sub">Yaptıkları</div>
        <div className="wd-timeline">
          {!w?.actions.length && <div className="muted small">Henüz bir şeye karışmadı.</div>}
          {w?.actions.slice(0, 30).map((a, i) => (
            <div key={i} className="wd-act small">
              <span className="muted">{timeOf(a.ts)}</span>
              <span>{a.text}</span>
            </div>
          ))}
        </div>

        {cfg && (
          <div className="wd-settings">
            <button className="wd-sub wd-toggle" onClick={() => setShowCfg(!showCfg)} aria-expanded={showCfg}>
              <ChevronRight className={showCfg ? 'open' : ''} /> Ayarlar
              {!showCfg && (
                <span className="muted small">
                  {' '}
                  · {cfg.enabled ? `ajana ${cfg.toolWarnMin} dk, sana ${cfg.toolAlertMin} dk${cfg.autoKillMin ? `, kes ${cfg.autoKillMin} dk` : ''}` : 'kapalı'}
                </span>
              )}
            </button>
            {showCfg && (
              <div className="wd-cfg">
                <label className="wd-switch-row small">
                  <span className="sp-switch mini">
                    <input type="checkbox" checked={cfg.enabled} onChange={(e) => save({ enabled: e.target.checked })} />
                    <span className="sp-switch-ui" />
                  </span>
                  Bekçi açık
                </label>
                <div className="wd-grid small">
                  <span>Uzun süren komutu ajana sor</span>
                  <input type="number" min={5} max={240} value={cfg.toolWarnMin} onChange={(e) => save({ toolWarnMin: Number(e.target.value) || 20 })} />
                  <span>dk</span>
                  <span>Sana sor</span>
                  <input type="number" min={10} max={480} value={cfg.toolAlertMin} onChange={(e) => save({ toolAlertMin: Number(e.target.value) || 45 })} />
                  <span>dk</span>
                  <span>Turu kes (tam otomatik)</span>
                  <input type="number" min={0} max={720} value={cfg.autoKillMin} onChange={(e) => save({ autoKillMin: Number(e.target.value) || 0 })} />
                  <span>dk · 0 = asla</span>
                </div>
                <label className="wd-switch-row small">
                  <span className="sp-switch mini">
                    <input type="checkbox" checked={cfg.memoryPause} onChange={(e) => save({ memoryPause: e.target.checked })} />
                    <span className="sp-switch-ui" />
                  </span>
                  Bellek baskısı kritikse projeleri duraklat, normale dönünce devam ettir
                </label>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
