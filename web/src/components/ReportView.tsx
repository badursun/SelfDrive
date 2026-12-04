import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, GitCommit, Layers, Loader2, MessageCircleQuestion, ShieldX } from 'lucide-react';
import type { ProjectReport } from '../../../server/report.ts';
import type { Task } from '../../../server/types.ts';
import { api } from '../api.ts';
import { Modal } from './bits.tsx';

const dt = (t: number) => new Date(t).toLocaleString('tr-TR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const hm = (t: number) => new Date(t).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
const VERDICT: Record<string, string> = { pass: 'denetçi kabul etti', fail: 'düzeltme istendi', needs_evidence: 'kanıt eksik', override: 'elle bitirildi' };
const INCIDENT: Record<string, string> = { limit: 'Limit', watchdog: 'Bekçi', fuse: 'Sigorta', error: 'Hata', attention: 'Sana soruldu', project: 'Proje', notice: 'Not' };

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
  onOpenTask?: (t: Task) => void;
  onClose: () => void;
}) {
  const [r, setR] = useState<ProjectReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const url = 'id' in src ? `/projects/${projectId}/reports/${src.id}` : `/projects/${projectId}/report?since=${src.since}`;
    api<ProjectReport>('GET', url).then(setR, (e) => setErr(e.message));
  }, [projectId, JSON.stringify(src)]);
  const task = (id: number) => tasks.find((t) => t.id === id);
  const link = (id: number, title: string) => {
    const t = task(id);
    return t && onOpenTask ? (
      <button className="rp-link" onClick={() => onOpenTask(t)}>
        #{id} {title}
      </button>
    ) : (
      <span>
        #{id} {title}
      </span>
    );
  };

  return (
    <Modal title={r ? `${r.projectName} · ${dt(r.since)} → ${hm(r.until)}` : 'Rapor'} onClose={onClose} wide>
      {!r && !err && (
        <div className="muted">
          <Loader2 className="spin" /> Hazırlanıyor…
        </div>
      )}
      {err && <div className="error">{err}</div>}
      {r && (
        <div className="report">
          <div className="rp-stats">
            <div className="rp-stat ok">
              <b>{r.done.length}</b> bitti
            </div>
            <div className="rp-stat bad">
              <b>{r.rejected.length}</b> geri döndü
            </div>
            <div className="rp-stat warn">
              <b>{r.board.blocked}</b> engelli
            </div>
            <div className="rp-stat">
              <b>{r.asks.length}</b> kararını bekliyor
            </div>
            <div className="rp-stat">
              <b>{r.commits.length}</b> commit
            </div>
            <div className="rp-stat muted">
              pano: {r.board.doing} yapılıyor · {r.board.review} incelemede · {r.board.open} açık
            </div>
          </div>

          {r.asks.length > 0 && (
            <section className="rp-sec attn">
              <h4>
                <MessageCircleQuestion /> Senden beklenen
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
              <CheckCircle2 /> Bitenler
            </h4>
            {!r.done.length && <div className="muted small">Bu aralıkta biten görev yok.</div>}
            {r.done.map((d) => (
              <div key={d.id} className="rp-row">
                {link(d.id, d.title)} <span className={`muted ${d.verdict === 'pass' ? 'ok-text' : ''}`}>· {d.verdict ? VERDICT[d.verdict] ?? d.verdict : 'doğrulama kaydı yok'}</span>
              </div>
            ))}
          </section>

          {r.rejected.length > 0 && (
            <section className="rp-sec">
              <h4>
                <ShieldX /> Geri dönenler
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
                <AlertTriangle /> Engelliler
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
                <AlertTriangle /> Olaylar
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
                <GitCommit /> Commit'ler{' '}
                {r.diff && (
                  <span className="muted small">
                    · {r.diff.files} dosya, <span className="ok-text">+{r.diff.insertions}</span> <span className="bad-text">−{r.diff.deletions}</span>
                  </span>
                )}
              </h4>
              {r.commits.slice(0, 20).map((c) => (
                <div key={c.hash} className="rp-row small">
                  <code>{c.hash}</code> {c.subject}
                </div>
              ))}
              {r.commits.length > 20 && <div className="muted small">… ve {r.commits.length - 20} commit daha</div>}
            </section>
          )}

          {r.phases.length > 0 && (
            <section className="rp-sec">
              <h4>
                <Layers /> Fazlar
              </h4>
              <div className="rp-phases">
                {r.phases.map((p) => (
                  <div key={p.phase} className="rp-phase" title={`${p.done}/${p.total} bitti`}>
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
              Kullanım: {r.usage.map((u) => `${u.name} ${u.windows.map((w) => `${w.label.toLowerCase()} %${Math.round(w.usedPercent)}`).join(', ')}`).join(' · ')}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
