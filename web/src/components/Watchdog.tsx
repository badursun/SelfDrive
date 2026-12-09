import { useState } from 'react';
import { CheckCircle2, ChevronRight, CircleAlert, Eye } from 'lucide-react';
import type { GlobalSettings } from '../../../server/types.ts';
import { api } from '../api.ts';
import { useStore } from '../store.ts';
import { Modal, timeOf } from './bits.tsx';
import { AutoPushSettings, GuardSettings } from './GuardSettings.tsx';
import buttonImg from '../assets/denetci-button.png';
import fullImg from '../assets/denetci-full.png';
import { t } from '../i18n.tsx';

const MOOD_TR = {
  sleep: t('uyuyor (kapalı)'),
  ok: t('her şey yolunda'),
  watch: t('bir şeyi izliyor'),
  alert: t('dikkat istiyor'),
  act: t('az önce bir şey yaptı'),
} as const;
const MOOD_LINE = {
  sleep: t('Bekçi kapalı. Açınca 20 saniyede bir kontrol etmeye başlar.'),
  ok: t('Her şey yolunda. Uzun süren komut, bellek sıkıntısı ya da limit sorunu yok.'),
  watch: t('Bir şeyi izliyor; henüz müdahale gerektirmiyor.'),
  alert: t('Senin bakman gereken bir şey var.'),
  act: t('Az önce bir şeye müdahale etti; ne yaptığı aşağıda.'),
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
      title={`${t('Bekçi: {mood}', { mood: MOOD_TR[mood] })}${worst ? ` — ${worst.label}: ${worst.detail}` : ''}`}
      aria-label={t('Bekçi')} data-m={t('Bekçi')}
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
    <Modal title={t('Bekçi')} subtitle={t('Makineyi ve ajanları izler, sorun çıkınca seni uyarır')} icon={<Eye />} size="lg" onClose={onClose}>
      <div className="wd-modal">
        <div className={`wd-hero mood-${mood}`}>
          <img src={fullImg} alt={t('Bekçi')} className="wd-hero-img" draggable={false} />
          <div className="wd-hero-text">
            <div className="wd-mood">
              <span className="wd-mood-dot" /> {MOOD_TR[mood]}
              <span className="spacer" />
              {cfg && (
                <label className="wd-switch" title={cfg.enabled ? t('Bekçiyi kapat') : t('Bekçiyi aç')}>
                  <span className="small">{cfg.enabled ? t('durum::Açık') : t('durum::Kapalı')}</span>
                  <span className="sp-switch">
                    <input type="checkbox" checked={cfg.enabled} onChange={(e) => save({ enabled: e.target.checked })} />
                    <span className="sp-switch-ui" />
                  </span>
                </label>
              )}
            </div>
            <p>{MOOD_LINE[mood]}</p>
            <p className="muted small">
              {t('Sen yokken işlerin sessizce takılmaması için 20 saniyede bir bakar: uzun süren komutlar, bellek baskısı, kullanım limitleri ve senden bekleyen kararlar.')}
              {w?.lastRun ? ` ${t('Son bakış {time}.', { time: timeOf(w.lastRun) })}` : ''}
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

        <div className="wd-sub">{t('Yaptıkları')}</div>
        <div className="wd-timeline">
          {!w?.actions.length && <div className="muted small">{t('Henüz bir şeye karışmadı.')}</div>}
          {w?.actions.slice(0, 30).map((a, i) => (
            <div key={i} className="wd-act small">
              <span className="muted">{timeOf(a.ts)}</span>
              <span>{a.text}</span>
            </div>
          ))}
        </div>

        <GuardSettings />
        <AutoPushSettings />

        {cfg && (
          <div className="wd-settings">
            <button className="wd-sub wd-toggle" onClick={() => setShowCfg(!showCfg)} aria-expanded={showCfg}>
              <ChevronRight className={showCfg ? 'open' : ''} /> {t('Ayarlar')}
              {!showCfg && (
                <span className="muted small">
                  {' '}
                  · {cfg.enabled
                    ? cfg.autoKillMin
                      ? t('ajana {warn} dk, sana {alert} dk, kes {kill} dk', { warn: cfg.toolWarnMin, alert: cfg.toolAlertMin, kill: cfg.autoKillMin })
                      : t('ajana {warn} dk, sana {alert} dk', { warn: cfg.toolWarnMin, alert: cfg.toolAlertMin })
                    : t('kapalı')}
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
                  {t('Bekçi açık')}
                </label>
                <div className="wd-grid small">
                  <span>{t('Uzun süren komutu ajana sor')}</span>
                  <input type="number" min={5} max={240} value={cfg.toolWarnMin} onChange={(e) => save({ toolWarnMin: Number(e.target.value) || 20 })} />
                  <span>{t('dk')}</span>
                  <span>{t('Sana sor')}</span>
                  <input type="number" min={10} max={480} value={cfg.toolAlertMin} onChange={(e) => save({ toolAlertMin: Number(e.target.value) || 45 })} />
                  <span>{t('dk')}</span>
                  <span>{t('Turu kes (tam otomatik)')}</span>
                  <input type="number" min={0} max={720} value={cfg.autoKillMin} onChange={(e) => save({ autoKillMin: Number(e.target.value) || 0 })} />
                  <span>{t('dk · 0 = asla')}</span>
                </div>
                <label className="wd-switch-row small">
                  <span className="sp-switch mini">
                    <input type="checkbox" checked={cfg.memoryPause} onChange={(e) => save({ memoryPause: e.target.checked })} />
                    <span className="sp-switch-ui" />
                  </span>
                  {t('Bellek baskısı kritikse projeleri duraklat, normale dönünce devam ettir')}
                </label>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
