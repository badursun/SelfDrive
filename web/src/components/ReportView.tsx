import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, GitCommit, Layers, Loader2, MessageCircleQuestion, ShieldX } from 'lucide-react';
import type { ProjectReport } from '../../../server/report.ts';
import type { Task } from '../../../server/types.ts';
import { api } from '../api.ts';
import { Modal } from './bits.tsx';
import { usageLabel } from './UsageBars.tsx';
import { fmtDateTime, fmtTime, locale, t, tx } from '../i18n.tsx';

const dt = (ts: number) => fmtDateTime(ts, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const hm = (ts: number) => fmtTime(ts, { hour: '2-digit', minute: '2-digit' });
const VERDICT: Record<string, string> = { pass: t('denetçi kabul etti'), fail: t('düzeltme istendi'), needs_evidence: t('kanıt eksik'), override: t('elle bitirildi') };
const INCIDENT: Record<string, string> = {
  limit: t('Limit'),
  watchdog: t('Bekçi'),
  fuse: t('Sigorta'),
  error: t('Hata'),
  attention: t('Sana soruldu'),
  project: t('Proje'),
  notice: t('Not'),
};

/** One page: what happened in a project over a period. `src` = a period (built now) or a stored daily report id. */
export function ReportView({
  projectId,
  src,
  tasks,
  onOpenTask,
  onClose,
}: {
  projectId: string;
  src: { since: number } | { id: string };
  tasks: Task[];
  onOpenTask?: (task: Task) => void;
  onClose: () => void;
}) {
  const [r, setR] = useState<ProjectReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const url = 'id' in src ? `/projects/${projectId}/reports/${src.id}` : `/projects/${projectId}/report?since=${src.since}`;
    api<ProjectReport>('GET', url).then(setR, (e) => setErr(e.message));
  }, [projectId, JSON.stringify(src)]);
  const task = (id: number) => tasks.find((x) => x.id === id);
  const link = (id: number, title: string) => {
    const found = task(id);
    return found && onOpenTask ? (
      <button className="rp-link" onClick={() => onOpenTask(found)}>
        #{id} {title}
      </button>
    ) : (
      <span>
        #{id} {title}
      </span>
    );
  };

  return (
    <Modal title={r ? t('{project} raporu', { project: r.projectName }) : t('Rapor')} subtitle={r ? `${dt(r.since)} → ${hm(r.until)}` : undefined} icon={<Layers />} size="lg" onClose={onClose}>
      {!r && !err && (
        <div className="muted">
          <Loader2 className="spin" /> {t('Hazırlanıyor…')}
        </div>
      )}
      {err && <div className="error">{err}</div>}
      {r && (
        <div className="report">
          <div className="rp-stats">
            <div className="rp-stat ok">
              {tx('<b>{n}</b> bitti', { n: r.done.length })}
            </div>
            <div className="rp-stat bad">
              {tx('<b>{n}</b> geri döndü', { n: r.rejected.length })}
            </div>
            <div className="rp-stat warn">
              {tx('<b>{n}</b> engelli', { n: r.board.blocked })}
            </div>
            <div className="rp-stat">
              {tx('<b>{n}</b> kararını bekliyor', { n: r.asks.length })}
            </div>
            <div className="rp-stat">
              {tx('<b>{n}</b> commit', { n: r.commits.length })}
            </div>
            <div className="rp-stat muted">
              {t('pano: {doing} yapılıyor · {review} incelemede · {open} açık', { doing: r.board.doing, review: r.board.review, open: r.board.open })}
            </div>
          </div>

          {r.asks.length > 0 && (
            <section className="rp-sec attn">
              <h4>
                <MessageCircleQuestion /> {t('Senden beklenen')}
              </h4>
              {r.asks.map((a, i) => (
                <div key={i} className="rp-row">
                  {a.need} <span className="muted">· {hm(a.createdAt)}</span>
                </div>
              ))}
            </section>
          )}

          <section className="rp-sec">
            <h4>
              <CheckCircle2 /> {t('Bitenler')}
            </h4>
            {!r.done.length && <div className="muted small">{t('Bu aralıkta biten görev yok.')}</div>}
            {r.done.map((d) => (
              <div key={d.id} className="rp-row">
                {link(d.id, d.title)} <span className={`muted ${d.verdict === 'pass' ? 'ok-text' : ''}`}>· {d.verdict ? VERDICT[d.verdict] ?? d.verdict : t('doğrulama kaydı yok')}</span>
              </div>
            ))}
          </section>

          {r.rejected.length > 0 && (
            <section className="rp-sec">
              <h4>
                <ShieldX /> {t('Geri dönenler')}
              </h4>
              {r.rejected.map((d, i) => (
                <div key={i} className="rp-row">
                  {link(d.id, d.title)} <span className="bad-text">· {VERDICT[d.verdict]}</span>
                  {d.summary && <div className="muted small">{d.summary}</div>}
                </div>
              ))}
            </section>
          )}

          {r.blocked.length > 0 && (
            <section className="rp-sec">
              <h4>
                <AlertTriangle /> {t('Engelliler')}
              </h4>
              {r.blocked.map((d) => (
                <div key={d.id} className="rp-row">
                  {link(d.id, d.title)}
                  {d.why && <div className="muted small">{d.why}</div>}
                </div>
              ))}
            </section>
          )}

          {r.incidents.length > 0 && (
            <section className="rp-sec">
              <h4>
                <AlertTriangle /> {t('Olaylar')}
              </h4>
              {r.incidents.map((e, i) => (
                <div key={i} className="rp-row small">
                  <span className="muted">{hm(e.ts)}</span> <b>{INCIDENT[e.type] ?? e.type}</b> {e.text}
                </div>
              ))}
            </section>
          )}

          {r.commits.length > 0 && (
            <section className="rp-sec">
              <h4>
                <GitCommit /> {t("Commit'ler")}{' '}
                {r.diff && (
                  <span className="muted small">
                    · {t('{n} dosya,', { n: r.diff.files })} <span className="ok-text">+{r.diff.insertions}</span> <span className="bad-text">−{r.diff.deletions}</span>
                  </span>
                )}
              </h4>
              {r.commits.slice(0, 20).map((c) => (
                <div key={c.hash} className="rp-row small">
                  <code>{c.hash}</code> {c.subject}
                </div>
              ))}
              {r.commits.length > 20 && <div className="muted small">{t('… ve {n} commit daha', { n: r.commits.length - 20 })}</div>}
            </section>
          )}

          {r.phases.length > 0 && (
            <section className="rp-sec">
              <h4>
                <Layers /> {t('Fazlar')}
              </h4>
              <div className="rp-phases">
                {r.phases.map((p) => (
                  <div key={p.phase} className="rp-phase" title={t('{done}/{total} bitti', { done: p.done, total: p.total })}>
                    <span>{p.phase}</span>
                    <div className="rp-pbar">
                      <div style={{ width: `${(p.done / Math.max(1, p.total)) * 100}%` }} />
                    </div>
                    <span className="muted small">
                      {p.done}/{p.total}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {r.usage.some((u) => u.windows.length) && (
            <div className="muted small">
              {t('Kullanım: {list}', {
                list: r.usage
                  .map((u) => `${u.name} ${u.windows.map((w) => `${usageLabel(w.label).toLocaleLowerCase(locale())} ${t('%{pct}', { pct: Math.round(w.usedPercent) })}`).join(', ')}`)
                  .join(' · '),
              })}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
