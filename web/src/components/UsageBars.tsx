import { useStore } from '../store.ts';

const hm = (t: number) => {
  const d = new Date(t);
  const today = new Date().toDateString() === d.toDateString();
  return today
    ? d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString('tr-TR', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
};
const SHORT: Record<string, string> = { '5 saat': '5s', Haftalık: 'hafta', Günlük: 'gün', Aylık: 'ay' };

/** Subscription usage per AI (session / weekly windows as the CLIs report them), above the system gauges. */
export function UsageBars() {
  const usage = useStore((s) => s.usage);
  if (!usage.length) return null;
  return (
    <div className="usage-bars">
      <div className="side-head">
        <span>KULLANIM</span>
      </div>
      <div className="ub-body">
        {usage.map((u) => {
          const limited = u.limitedUntil && u.limitedUntil > Date.now();
          const days = u.loginExpiresAt ? (u.loginExpiresAt - Date.now()) / 86400_000 : null;
          return (
            <div key={u.provider} className="ub-row">
              <span className="ub-name" title={`${u.name}${u.plan ? ` · ${u.plan}` : ''} · ${hm(u.updatedAt)} itibarıyla`}>
                {u.name}
              </span>
              <div className="ub-windows">
                {u.windows.map((w) => {
                  const pct = Math.round(w.usedPercent);
                  const cls = pct >= 90 ? 'bad' : pct >= 70 ? 'warn' : '';
                  return (
                    <div key={w.key} className="ub-win" title={`${w.label}: %${pct} kullanıldı${w.resetsAt ? ` · sıfırlanma ${hm(w.resetsAt)}` : ''}`}>
                      <span className="ub-label">{SHORT[w.label] ?? w.label}</span>
                      <div className="ub-bar">
                        <div className={cls} style={{ width: `${Math.min(100, pct)}%` }} />
                      </div>
                      <span className={`ub-pct ${cls}`}>%{pct}</span>
                    </div>
                  );
                })}
                {!u.windows.length && <span className="muted small">henüz veri yok (ajan çalışınca gelir)</span>}
              </div>
              {limited && <div className="ub-alert">Limit doldu · {hm(u.limitedUntil!)}'de devam</div>}
              {days != null && days < 4 && (
                <div className={`ub-alert ${days < 1 ? 'bad' : ''}`} title="Terminalde: claude auth login">
                  Oturum {days < 0 ? 'bitti' : `${hm(u.loginExpiresAt!)}'de bitiyor`} · yenile: <code>claude auth login</code>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
