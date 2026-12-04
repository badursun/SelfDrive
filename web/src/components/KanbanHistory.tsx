import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Evidence, Task, TaskHistoryItem } from '../../../server/types.ts';
import { api } from '../api.ts';
import { HistoryLine, TaskDialog } from './Kanban.tsx';
import { ReportView } from './ReportView.tsx';
import { FileBarChart } from 'lucide-react';
import { fmtDateTime, fmtTime, t, tx } from '../i18n.tsx';

/** When the user last looked at a project (the tab was visible), per project. */
export const lastSeenKey = (projectId: string) => `selfdrive.lastSeen.${projectId}`;

const PRESETS: { id: string; label: string; ms?: number }[] = [
  { id: 'seen', label: t('Son bakışımdan beri') },
  { id: '1h', label: t('Son 1 saat'), ms: 3600_000 },
  { id: '6h', label: t('Son 6 saat'), ms: 6 * 3600_000 },
  { id: '24h', label: t('Son 24 saat'), ms: 24 * 3600_000 },
  { id: 'custom', label: t('Tarih / saat seç') },
];

const toLocalInput = (ts: number) => {
  const d = new Date(ts - new Date().getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
};
const dayHour = (ts: number) =>
  fmtDateTime(ts, { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(/:\d\d$/, ':00');
const hm = (ts: number) => fmtTime(ts, { hour: '2-digit', minute: '2-digit' });

/** Kanban timeline: what happened to which task since a chosen moment; a click opens the task. */
export function KanbanHistory({ projectId, tasks, evidence, awayFrom }: { projectId: string; tasks: Task[]; evidence: Evidence[]; awayFrom: number | null }) {
  const [preset, setPreset] = useState('seen');
  const [custom, setCustom] = useState(() => toLocalInput(Date.now() - 3600_000));
  const [items, setItems] = useState<TaskHistoryItem[] | null>(null);
  const [only, setOnly] = useState<string | null>(null);
  const [open, setOpen] = useState<Task | null>(null);
  const [report, setReport] = useState(false);

  const since = useMemo(() => {
    const p = PRESETS.find((x) => x.id === preset)!;
    if (p.ms) return Date.now() - p.ms;
    if (preset === 'custom') return new Date(custom).getTime() || 0;
    return awayFrom ?? Date.now() - 3600_000;
  }, [preset, custom, awayFrom]);

  useEffect(() => {
    let stop = false;
    const load = () =>
      api<TaskHistoryItem[]>('GET', `/projects/${projectId}/history?since=${since}`)
        .then((r) => !stop && setItems(r))
        .catch(() => {});
    void load();
    const id = setInterval(load, 15_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [projectId, since]);

  const counts = useMemo(() => {
    const c = { done: 0, blocked: 0, review: 0, created: 0, comment: 0, verdict: 0, moved: 0 };
    for (const h of items ?? []) {
      if (h.kind === 'status') {
        c.moved++;
        if (h.to === 'done') c.done++;
        if (h.to === 'blocked') c.blocked++;
        if (h.to === 'review') c.review++;
      } else if (h.kind === 'created') c.created++;
      else if (h.kind === 'comment') c.comment++;
      else if (h.kind === 'verdict') c.verdict++;
    }
    return c;
  }, [items]);

  const filtered = (items ?? []).filter((h) => {
    if (!only) return true;
    if (only === 'done' || only === 'blocked' || only === 'review') return h.kind === 'status' && h.to === only;
    if (only === 'moved') return h.kind === 'status';
    return h.kind === only;
  });
  // Group by hour so a long night reads as a few blocks.
  const groups: { key: string; list: TaskHistoryItem[] }[] = [];
  for (const h of filtered) {
    const key = dayHour(h.ts);
    if (groups.at(-1)?.key !== key) groups.push({ key, list: [] });
    groups.at(-1)!.list.push(h);
  }

  const chip = (id: string, n: number, label: ReactNode, cls = '') => (
    <button key={id} className={`kh-chip ${cls} ${only === id ? 'on' : ''}`} disabled={!n} onClick={() => setOnly(only === id ? null : id)}>
      {label}
    </button>
  );

  return (
    <div className="khist">
      <div className="kh-bar">
        <select value={preset} onChange={(e) => setPreset(e.target.value)}>
          {PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.id === 'seen' && awayFrom ? `${p.label} (${hm(awayFrom)})` : p.label}
            </option>
          ))}
        </select>
        {preset === 'custom' && <input type="datetime-local" value={custom} onChange={(e) => setCustom(e.target.value)} />}
        <button className="with-icon" onClick={() => setReport(true)} title={t('Bu aralığın tek sayfalık özeti')}>
          <FileBarChart /> {t('Rapor')}
        </button>
        <span className="kh-chips">
          {chip('done', counts.done, tx('<b>{n}</b> bitti', { n: counts.done }), 'c-done')}
          {chip('review', counts.review, tx('<b>{n}</b> incelemeye', { n: counts.review }), 'c-review')}
          {chip('blocked', counts.blocked, tx('<b>{n}</b> engellendi', { n: counts.blocked }), 'c-blocked')}
          {chip('created', counts.created, tx('<b>{n}</b> yeni görev', { n: counts.created }))}
          {chip('verdict', counts.verdict, tx('<b>{n}</b> karar', { n: counts.verdict }))}
          {chip('comment', counts.comment, tx('<b>{n}</b> yorum', { n: counts.comment }))}
          {chip('moved', counts.moved, tx('<b>{n}</b> taşıma', { n: counts.moved }))}
        </span>
      </div>
      <div className="kh-list">
        {!items && <div className="muted small">{t('Yükleniyor…')}</div>}
        {items && !filtered.length && <div className="muted small">{t('Bu aralıkta kanbanda bir değişiklik yok.')}</div>}
        {groups.map((g) => (
          <div key={g.key} className="kh-group">
            <div className="kh-group-head">{g.key}</div>
            {g.list.map((h, i) => {
              const task = tasks.find((x) => x.id === h.taskId);
              return (
                <div key={i} className={`kh-row ${task ? 'link' : ''}`} onClick={() => task && setOpen(task)} title={task ? t('Görevi aç') : t('Görev silinmiş')}>
                  <span className="kh-time">{hm(h.ts)}</span>
                  <HistoryLine h={h} withTask />
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {report && <ReportView projectId={projectId} src={{ since }} tasks={tasks} onOpenTask={(t) => (setReport(false), setOpen(t))} onClose={() => setReport(false)} />}
      {open && <TaskDialog projectId={projectId} task={tasks.find((x) => x.id === open.id) ?? open} evidence={evidence} onClose={() => setOpen(null)} />}
    </div>
  );
}
