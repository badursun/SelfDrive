import { useStore } from '../store.ts';
import { SectionHead } from './SideSection.tsx';
import { fmtDateTime, fmtTime, t, tx } from '../i18n.tsx';

const hm = (ts: number) => {
  const d = new Date(ts);
  const today = new Date().toDateString() === d.toDateString();
  return today ? fmtTime(d, { hour: '2-digit', minute: '2-digit' }) : fmtDateTime(d, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
};
// keys are the window labels the daemon sends
const SHORT: Record<string, string> = { '5 saat': t('5s'), Haftalık: t('hafta'), Günlük: t('gün'), Aylık: t('ay') };
// the full names, in the interface language (the daemon sends them in Turkish)
export const usageLabel = (label: string) => FULL[label] ?? label;
const FULL: Record<string, string> = { '5 saat': t('5 saat'), Haftalık: t('Haftalık'), Günlük: t('Günlük'), Aylık: t('Aylık'), Birincil: t('Birincil'), İkincil: t('İkincil') };

/** Subscription usage per AI (session / weekly windows as the CLIs report them), above the system gauges. */
export function UsageBars({ collapsed = false, onToggle = () => {} }: { collapsed?: boolean; onToggle?: () => void }) {
  const usage = useStore((s) => s.usage);
  return (
    <div className="usage-bars">
      <SectionHead title={t('KULLANIM')} collapsed={collapsed} onToggle={onToggle}>
        {collapsed && (
          <span className="muted small">
            {usage
              .filter((u) => u.windows.length)
              .map((u) => `${u.name} ${t('%{pct}', { pct: Math.round(Math.max(...u.windows.map((w) => w.usedPercent))) })}`)
              .join(' · ')}
          </span>
        )}
      </SectionHead>
      {!usage.length && <div className="muted small ub-body">{t('Henüz veri yok.')}</div>}
      <div className="ub-body">
        {usage.map((u) => {
          const limited = u.limitedUntil && u.limitedUntil > Date.now();
          const days = u.loginExpiresAt ? (u.loginExpiresAt - Date.now()) / 86400_000 : null;
          return (
            <div key={u.provider} className="ub-row">
              <span className="ub-name" title={t('{name} · {time} itibarıyla', { name: `${u.name}${u.plan ? ` · ${u.plan}` : ''}`, time: hm(u.updatedAt) })}>
                {u.name}
              </span>
              <div className="ub-windows">
                {u.windows.map((w) => {
                  const pct = Math.round(w.usedPercent);
                  const cls = pct >= 90 ? 'bad' : pct >= 70 ? 'warn' : '';
                  return (
                    <div key={w.key} className="ub-win" title={
                        w.resetsAt
                          ? t('{label}: %{pct} kullanıldı · sıfırlanma {time}', { label: FULL[w.label] ?? w.label, pct, time: hm(w.resetsAt) })
                          : t('{label}: %{pct} kullanıldı', { label: FULL[w.label] ?? w.label, pct })
                      }>
                      <span className="ub-label">{SHORT[w.label] ?? w.label}</span>
                      <div className="ub-bar">
                        <div className={cls} style={{ width: `${Math.min(100, pct)}%` }} />
                      </div>
                      <span className={`ub-pct ${cls}`}>{t('%{pct}', { pct })}</span>
                    </div>
                  );
                })}
                {!u.windows.length && <span className="muted small">{t('henüz veri yok (ajan çalışınca gelir)')}</span>}
              </div>
              {limited && <div className="ub-alert">{t("Limit doldu · {time}'de devam", { time: hm(u.limitedUntil!) })}</div>}
              {days != null && days < 4 && (
                <div className={`ub-alert ${days < 1 ? 'bad' : ''}`} title={t('Terminalde: {cmd}', { cmd: 'claude auth login' })}>
                  {days < 0
                    ? tx('Oturum bitti · yenile: <code>{cmd}</code>', { cmd: 'claude auth login' })
                    : tx("Oturum {time}'de bitiyor · yenile: <code>{cmd}</code>", { time: hm(u.loginExpiresAt!), cmd: 'claude auth login' })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
