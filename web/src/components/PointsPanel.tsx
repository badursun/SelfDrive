import { useEffect, useState } from 'react';
import { ChevronRight, GitCommitHorizontal, Loader2, RotateCcw, TriangleAlert } from 'lucide-react';
import type { TaskPoint } from '../../../server/gitpoints.ts';
import type { Project } from '../../../server/types.ts';
import { api, onMessage } from '../api.ts';
import { Modal, timeOf } from './bits.tsx';
import { useAlert, useConfirm } from './ui.tsx';

const VERDICT: Record<string, string> = { pass: 'doğrulandı', fail: 'düzeltme', needs_evidence: 'kanıt eksik', override: 'elle bitti' };

/** Closed tasks as git checkpoints: what each changed, and a one-click revert of its commits. */
export function PointsPanel({ project }: { project: Project }) {
  const alert = useAlert();
  const confirm = useConfirm();
  const [points, setPoints] = useState<TaskPoint[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [diff, setDiff] = useState<TaskPoint | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const load = () => api<TaskPoint[]>('GET', `/projects/${project.id}/points`).then(setPoints).catch(() => setPoints([]));
  useEffect(() => {
    void load();
    return onMessage((m) => m.type === 'points' && m.projectId === project.id && void load());
  }, [project.id]);

  const revert = async (p: TaskPoint) => {
    const ok = await confirm({
      title: `#${p.taskId} geri alınsın mı?`,
      description: `Bu görevin ${p.commits.length} commit'i "git revert" ile geri alınır: geçmiş silinmez, üstüne geri alan commit'ler eklenir. Çalışma alanı temiz olmalı. Yöneticiye not düşülür.`,
      confirmLabel: 'Geri al',
      destructive: true,
    });
    if (!ok) return;
    setBusy(p.taskId);
    try {
      const r = await api<{ reverted: number }>('POST', `/projects/${project.id}/points/${p.taskId}/revert`, {});
      alert('Geri alındı', `${r.reverted} commit geri alındı.`);
      void load();
    } catch (e: any) {
      alert('Geri alınamadı', e.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="side-panel">
      <div className="sp-head">
        <GitCommitHorizontal />
        <b>Kontrol noktaları</b>
        <span className="muted small">{points?.length ?? 0}</span>
      </div>
      <div className="sp-note muted small">
        Biten her görevin git kaydı: başladığı ve bittiği nokta, aradaki commit'ler ve değişen satırlar. Değişikliklere bakabilir, gerekirse görevin
        commit'lerini tek seferde geri alabilirsin.
      </div>
      <div className="sp-list">
        {!points && <div className="muted small sp-empty">Yükleniyor…</div>}
        {points?.length === 0 && <div className="muted small sp-empty">Henüz kapanan görev yok. Bir görev "bitti"ye geçince burada görünür.</div>}
        {points?.map((p) => (
          <div key={p.taskId} className={`point ${p.reverted ? 'reverted' : ''}`}>
            <button className="point-head" onClick={() => setOpen(open === p.taskId ? null : p.taskId)}>
              <ChevronRight className={`chev ${open === p.taskId ? 'open' : ''}`} />
              <span className="point-title">
                #{p.taskId} {p.title}
              </span>
            </button>
            <div className="point-meta small">
              <span className="muted">{timeOf(p.closedAt)}</span>
              {p.verdict && <span className={`vchip ${p.verdict}`}>{VERDICT[p.verdict] ?? p.verdict}</span>}
              <span>{p.commits.length} commit</span>
              {p.files > 0 && (
                <span>
                  {p.files} dosya <span className="ok-text">+{p.insertions}</span> <span className="bad-text">−{p.deletions}</span>
                </span>
              )}
              {p.reverted && <span className="bad-text">geri alındı</span>}
            </div>
            {p.dirty.length > 0 && (
              <div className="point-warn small" title={p.dirty.join('\n')}>
                <TriangleAlert /> Kapanırken {p.dirty.length} commit edilmemiş değişiklik vardı (görevin commit'lerinde yok)
              </div>
            )}
            {open === p.taskId && (
              <div className="point-body">
                {p.commits.length ? (
                  p.commits.map((c) => (
                    <div key={c.hash} className="small">
                      <code>{c.hash}</code> {c.subject}
                    </div>
                  ))
                ) : (
                  <div className="muted small">Bu görev sırasında commit atılmadı.</div>
                )}
                <div className="row" style={{ marginTop: 6 }}>
                  {p.commits.length > 0 && <button onClick={() => setDiff(p)}>Değişiklikler</button>}
                  {p.commits.length > 0 && !p.reverted && (
                    <button className="ghost danger with-icon" disabled={busy === p.taskId} onClick={() => revert(p)}>
                      {busy === p.taskId ? <Loader2 className="spin" /> : <RotateCcw />} Geri al
                    </button>
                  )}
                </div>
                {p.headBefore && (
                  <div className="muted small">
                    <code>{p.headBefore.slice(0, 9)}</code> → <code>{p.headAfter?.slice(0, 9)}</code> · {p.ref}
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      {diff && <DiffView projectId={project.id} point={diff} onClose={() => setDiff(null)} />}
    </div>
  );
}

function DiffView({ projectId, point, onClose }: { projectId: string; point: TaskPoint; onClose: () => void }) {
  const [d, setD] = useState<{ stat: string; diff: string; truncated: boolean } | null>(null);
  useEffect(() => {
    api<{ stat: string; diff: string; truncated: boolean }>('GET', `/projects/${projectId}/points/${point.taskId}/diff`).then(setD, () => setD({ stat: '', diff: '(okunamadı)', truncated: false }));
  }, [point.taskId]);
  return (
    <Modal title={`#${point.taskId} ${point.title} · değişiklikler`} onClose={onClose} wide>
      {!d ? (
        <div className="muted">Yükleniyor…</div>
      ) : (
        <div className="diff-view">
          <pre className="diff-stat">{d.stat}</pre>
          <pre className="diff">
            {d.diff.split('\n').map((l, i) => (
              <div key={i} className={l.startsWith('+') && !l.startsWith('+++') ? 'add' : l.startsWith('-') && !l.startsWith('---') ? 'del' : l.startsWith('@@') ? 'hunk' : l.startsWith('diff ') ? 'file' : ''}>
                {l || ' '}
              </div>
            ))}
          </pre>
          {d.truncated && <div className="muted small">Fark çok büyük; ilk 400 KB gösteriliyor.</div>}
        </div>
      )}
    </Modal>
  );
}
