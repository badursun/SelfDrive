import { useEffect, useState } from 'react';
import { CheckCircle2, Download, ExternalLink, Loader2, RefreshCw, X } from 'lucide-react';
import type { ReleaseView } from '../../../server/releaseCheck.ts';
import { api } from '../api.ts';
import { setRelease, useStore } from '../store.ts';
import { Markdown, Modal, ModalFooter } from './bits.tsx';
import { t } from '../i18n.tsx';

/** The headline the billboard scrolls: this machine first, then the paired machines that are behind. */
function headline(v: ReleaseView): string {
  const parts: string[] = [];
  if (v.newer && v.latest) parts.push(t('Yeni Sürüm {version} Yayında', { version: v.latest.version }));
  if (v.peers.length) parts.push(t('Güncellenebilecek makineler: {list}', { list: v.peers.map((p) => `${p.name} (${p.version ?? '?'})`).join(', ') }));
  return parts.join('   •   ');
}

/**
 * A blue billboard across the top when a newer SelfDrive is out (or a paired machine is behind). Clicking it opens
 * the release notes and the update buttons; "remind me later" hides it for a day, "skip" until the next release.
 */
export function ReleaseBanner() {
  const v = useStore((s) => s.release);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    // the WebSocket brings changes; this also catches peers that fell behind while nothing was broadcast
    const load = () => void api<ReleaseView>('GET', '/system/release').then(setRelease).catch(() => {});
    load();
    const timer = setInterval(load, 5 * 60_000);
    return () => clearInterval(timer);
  }, []);
  if (!v) return null;
  const busy = !!v.applying && !v.applying.error;
  return (
    <>
      {(v.banner || busy) && (
        <div className="release-banner" role="status">
          <button className="release-marquee" onClick={() => setOpen(true)} title={t('Ayrıntılar ve güncelleme')}>
            <span className="release-track">
              <span>{busy ? `${t('Güncelleniyor')}: ${v.applying!.step}` : headline(v)}</span>
              <span aria-hidden="true">{busy ? `${t('Güncelleniyor')}: ${v.applying!.step}` : headline(v)}</span>
            </span>
          </button>
          <button className="release-cta" onClick={() => setOpen(true)}>
            <Download /> {t('Güncelle')}
          </button>
          {!busy && (
            <button className="release-close" title={t('Sonra hatırlat')} onClick={() => void api('POST', '/system/release/dismiss', { how: 'later' })}>
              <X />
            </button>
          )}
        </div>
      )}
      {open && <ReleaseModal onClose={() => setOpen(false)} />}
    </>
  );
}

export function ReleaseModal({ onClose }: { onClose: () => void }) {
  const v = useStore((s) => s.release);
  const [err, setErr] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  if (!v) return null;
  const busy = !!v.applying && !v.applying.error;
  const act = (fn: () => Promise<unknown>) => async () => {
    setErr(null);
    try {
      await fn();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <Modal title={t('SelfDrive güncellemeleri')} subtitle={v.newer && v.latest ? t('Yeni sürüm: {version}', { version: v.latest.version }) : t('Bu makine ve bağlı makineler')} icon={<Download />} size="lg" onClose={onClose}>
      <div className="release-modal">
        <div className="release-row">
          <div>
            <b>{t('Bu makine')}</b>
            <div className="small muted">
              {v.current.version}
              {v.current.commit ? ` (${v.current.commit})` : ''} · {v.current.installed ? t('kurulum') : t('kaynak koddan çalışıyor')}
              {v.newer && v.latest ? ` → ${v.latest.version}` : ''}
            </div>
            {!v.newer && <div className="small ok-text"><CheckCircle2 /> {t('En son sürüm çalışıyor')}</div>}
            {v.applying && <div className={`small ${v.applying.error ? 'warn-text' : 'muted'}`}>{v.applying.error ?? v.applying.step}</div>}
          </div>
          {v.newer && (
            <button className="primary with-icon" disabled={busy} onClick={act(() => api('POST', '/system/release/apply'))}>
              {busy ? <Loader2 className="spin" /> : <Download />} {t('Güncelle')}
            </button>
          )}
        </div>
        {v.newer && (
          <p className="small muted">
            {v.current.installed
              ? t('Yeni sürüm indirilir ve kurulur. Önce projeler güvenli noktada duraklatılır, SelfDrive yeniden başlar ve ajanlar aynı oturumlarıyla devam eder.')
              : t('Bu makine kaynak koddan çalışıyor: git ile hızlı ileri alınır (yerel commit\'lerin varsa dokunmaz), gerekirse bağımlılıklar kurulur ve arayüz derlenir; sonra projeler güvenli noktada duraklatılıp SelfDrive yeniden başlar.')}
          </p>
        )}

        {v.peers.length > 0 && <div className="wd-sub">{t('Bağlı makineler')}</div>}
        {v.peers.map((p) => {
          const job = v.peerJobs[p.id];
          const running = job?.state === 'running';
          return (
            <div key={p.id} className="release-row">
              <div>
                <b>{p.name}</b>
                <div className="small muted">
                  {p.version ?? '?'} → {v.newer && v.latest ? v.latest.version : v.current.version}
                </div>
                {job && <div className={`small ${job.state === 'error' ? 'warn-text' : 'muted'}`}>{job.error ?? job.step}</div>}
                {!p.canUpdate && <div className="small muted">{t('Kaynak koddan çalışıyor ya da ulaşılamıyor; o makinede güncellenmeli.')}</div>}
              </div>
              {p.canUpdate && (
                <button className="with-icon" disabled={running} onClick={act(() => api('POST', `/mesh/peers/${p.id}/safe-update`))}>
                  {running ? <Loader2 className="spin" /> : <Download />} {t('Güncelle')}
                </button>
              )}
            </div>
          );
        })}
        {v.peers.length > 0 && (
          <p className="small muted">{t('Bağlı makinede de önce projeler güvenli noktada duraklatılır, güncelleme bitince devam ettirilir.')}</p>
        )}

        {v.latest?.notes && (
          <>
            <div className="wd-sub">
              {t('{version} sürüm notları', { version: v.latest.version })}{' '}
              <a href={v.latest.url} target="_blank" rel="noreferrer" className="small">
                GitHub <ExternalLink className="release-link-icon" />
              </a>
            </div>
            <div className="release-notes">
              <Markdown text={v.latest.notes} />
            </div>
          </>
        )}
        {err && <div className="small warn-text">{err}</div>}
        <ModalFooter
          start={
            <>
              <button
                className="ghost with-icon"
                disabled={checking}
                onClick={act(async () => {
                  setChecking(true);
                  try {
                    await api('POST', '/system/release/check');
                  } finally {
                    setChecking(false);
                  }
                })}
              >
                {checking ? <Loader2 className="spin" /> : <RefreshCw />} {t('Şimdi kontrol et')}
              </button>
              <span>
                {v.checkedAt ? t('Son kontrol: {time}', { time: new Date(v.checkedAt).toLocaleString() }) : t('Henüz kontrol edilmedi')}
                {v.error ? ` · ${t('hata: {error}', { error: v.error })}` : ''}
                {!v.enabled ? ` · ${t('otomatik kontrol kapalı (Genel ayarlar)')}` : ''}
              </span>
            </>
          }
        >
          {v.banner ? (
            <>
              <button onClick={act(async () => (await api('POST', '/system/release/dismiss', { how: 'skip' }), onClose()))}>{t('Bu sürümü atla')}</button>
              <button onClick={act(async () => (await api('POST', '/system/release/dismiss', { how: 'later' }), onClose()))}>{t('Sonra hatırlat')}</button>
            </>
          ) : (
            <button onClick={onClose}>{t('Kapat')}</button>
          )}
        </ModalFooter>
      </div>
    </Modal>
  );
}
