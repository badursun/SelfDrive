import { useEffect, useState } from 'react';
import { ChevronRight, GitCommitHorizontal, Loader2, RotateCcw, TriangleAlert } from 'lucide-react';
import type { TaskPoint } from '../../../server/gitpoints.ts';
import type { Project } from '../../../server/types.ts';
import { api, onMessage } from '../api.ts';
import { Modal, timeOf } from './bits.tsx';
import { useAlert, useConfirm } from './ui.tsx';
import { t } from '../i18n.tsx';

const VERDICT: Record<string, string> = { pass: t('doğrulandı'), fail: t('düzeltme'), needs_evidence: t('kanıt eksik'), override: t('elle bitti') };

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
      title: t('#{id} geri alınsın mı?', { id: p.taskId }),
      description: t(
        "Bu görevin {n} commit'i \"{cmd}\" ile geri alınır: geçmiş silinmez, üstüne geri alan commit'ler eklenir. Çalışma alanı temiz olmalı. Yöneticiye not düşülür.",
        { n: p.commits.length, cmd: 'git revert' },
      ),
      confirmLabel: t('Geri al'),
      destructive: true,
    });
    if (!ok) return;
    setBusy(p.taskId);
    try {
      const r = await api<{ reverted: number }>('POST', `/projects/${project.id}/points/${p.taskId}/revert`, {});
      alert(t('Geri alındı'), t('{n} commit geri alındı.', { n: r.reverted }));
      void load();
    } catch (e: any) {
      alert(t('Geri alınamadı'), e.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="side-panel">
      <div className="sp-head">
        <GitCommitHorizontal />
        <b>{t('Kontrol noktaları')}</b>
        <span className="muted small">{points?.length ?? 0}</span>
      </div>
      <div className="sp-note muted small">
        {t(
          "Biten her görevin git kaydı: başladığı ve bittiği nokta, aradaki commit'ler ve değişen satırlar. Değişikliklere bakabilir, gerekirse görevin commit'lerini tek seferde geri alabilirsin.",
        )}
      </div>
      <div className="sp-list">
        {!points && <div className="muted small sp-empty">{t('Yükleniyor…')}</div>}
        {points?.length === 0 && <div className="muted small sp-empty">{t('Henüz kapanan görev yok. Bir görev "bitti"ye geçince burada görünür.')}</div>}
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
              <span>{t('{n} commit', { n: p.commits.length })}</span>
              {p.files > 0 && (
                <span>
                  {t('{n} dosya', { n: p.files })} <span className="ok-text">+{p.insertions}</span> <span className="bad-text">−{p.deletions}</span>
                </span>
              )}
              {p.reverted && <span className="bad-text">{t('geri alındı')}</span>}
            </div>
            {p.dirty.length > 0 && (
              <div className="point-warn small" title={p.dirty.join('\n')}>
                <TriangleAlert /> {t("Kapanırken {n} commit edilmemiş değişiklik vardı (görevin commit'lerinde yok)", { n: p.dirty.length })}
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
                  <div className="muted small">{t('Bu görev sırasında commit atılmadı.')}</div>
                )}
                <div className="row" style={{ marginTop: 6 }}>
                  {p.commits.length > 0 && <button onClick={() => setDiff(p)}>{t('Değişiklikler')}</button>}
                  {p.commits.length > 0 && !p.reverted && (
                    <button className="ghost danger with-icon" disabled={busy === p.taskId} onClick={() => revert(p)}>
                      {busy === p.taskId ? <Loader2 className="spin" /> : <RotateCcw />} {t('Geri al')}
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
    api<{ stat: string; diff: string; truncated: boolean }>('GET', `/projects/${projectId}/points/${point.taskId}/diff`).then(setD, () => setD({ stat: '', diff: t('(okunamadı)'), truncated: false }));
  }, [point.taskId]);
  return (
    <Modal title={t('#{id} değişiklikleri', { id: point.taskId })} subtitle={point.title} icon={<GitCommitHorizontal />} size="xl" onClose={onClose}>
      {!d ? (
        <div className="muted">{t('Yükleniyor…')}</div>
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
          {d.truncated && <div className="muted small">{t('Fark çok büyük; ilk 400 KB gösteriliyor.')}</div>}
        </div>
      )}
    </Modal>
  );
}
