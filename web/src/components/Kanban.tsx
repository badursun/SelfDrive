import { useEffect, useState } from 'react';
import type { Evidence, Task, TaskComment, TaskPriority, TaskStatus, Verdict } from '../../../server/types.ts';
import { api } from '../api.ts';
import { Markdown, Modal, timeOf } from './bits.tsx';
import { useConfirm } from './ui.tsx';
import { ListChecks, Loader2, MessageSquare, Plus, ShieldCheck, ShieldX } from 'lucide-react';

const COLUMNS: { id: TaskStatus; label: string }[] = [
  { id: 'backlog', label: 'Backlog' },
  { id: 'todo', label: 'Yapılacak' },
  { id: 'in_progress', label: 'Yapılıyor' },
  { id: 'review', label: 'İncelemede' },
  { id: 'blocked', label: 'Engelli' },
  { id: 'done', label: 'Bitti' },
];
const PAGE = 100;
const PRIORITY_LABEL: Record<TaskPriority, string> = { low: 'düşük', normal: 'normal', high: 'yüksek', urgent: 'acil' };

/** Acceptance criteria are the "- [ ] …" lines of a description. */
const criteriaCount = (d: string) => d.split('\n').filter((l) => /^\s*[-*]\s*\[[ xX]\]\s+\S/.test(l)).length;

export function Kanban({
  projectId,
  tasks,
  evidence = [],
  verifying = [],
}: {
  projectId: string;
  tasks: Task[];
  evidence?: Evidence[];
  verifying?: { taskId: number; step: string }[];
}) {
  // Latest verification state per task, for the card badges.
  const vstate = new Map<number, { verdict?: Verdict; current: boolean }>();
  for (const e of evidence) {
    if (e.taskId == null) continue;
    if (e.kind === 'observation') vstate.set(e.taskId, { ...vstate.get(e.taskId), current: false });
    if (e.kind === 'verdict') vstate.set(e.taskId, { verdict: e.data as Verdict, current: true });
  }
  const [editing, setEditing] = useState<Task | 'new' | null>(null);
  const [over, setOver] = useState<TaskStatus | null>(null);
  // Big boards (thousands of cards) would freeze the page: draw a slice per column, more on demand.
  const [limit, setLimit] = useState<Record<string, number>>({});

  const move = (id: number, status: TaskStatus) => api('PATCH', `/projects/${projectId}/tasks/${id}`, { status });

  return (
    <div className="kanban">
      {COLUMNS.map((col) => {
        const list = tasks.filter((t) => t.status === col.id);
        return (
          <div
            key={col.id}
            className={`col c-${col.id} ${over === col.id ? 'over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(col.id);
            }}
            onDragLeave={() => setOver(null)}
            onDrop={(e) => {
              setOver(null);
              const id = Number(e.dataTransfer.getData('text/task'));
              if (id) void move(id, col.id);
            }}
          >
            <div className="col-head">
              <span className="col-dot" />
              {col.label} <span className="muted">{list.length}</span>
              {col.id === 'todo' && (
                <button className="ghost icon" onClick={() => setEditing('new')} title="Görev ekle">
                  <Plus />
                </button>
              )}
            </div>
            {list.slice(0, limit[col.id] ?? PAGE).map((t) => (
              <div
                key={t.id}
                className={`card p-${t.priority}`}
                draggable
                onDragStart={(e) => e.dataTransfer.setData('text/task', String(t.id))}
                onClick={() => setEditing(t)}
                title={t.description}
              >
                <div className="card-title">
                  <span className="muted">#{t.id}</span> {t.title}
                </div>
                <div className="card-meta">
                  {t.priority !== 'normal' && <span className={`chip p-${t.priority}`}>{PRIORITY_LABEL[t.priority]}</span>}
                  {(() => {
                    const total = criteriaCount(t.description);
                    const v = vstate.get(t.id);
                    const step = verifying.find((x) => x.taskId === t.id)?.step;
                    const ok = v?.current && v.verdict ? v.verdict.criteria.filter((c) => c.ok).length : null;
                    return (
                      <>
                        {total > 0 && (
                          <span className={`crit ${ok === total ? 'all' : ''}`} title="Kabul kriterleri (doğrulanan / toplam)">
                            <ListChecks /> {ok ?? 0}/{total}
                          </span>
                        )}
                        {step ? (
                          <span className="vchip run" title={step}>
                            <Loader2 className="spin" /> kontrol
                          </span>
                        ) : v?.current && v.verdict ? (
                          <span className={`vchip ${v.verdict.verdict}`} title={v.verdict.summary}>
                            {v.verdict.verdict === 'pass' ? <ShieldCheck /> : <ShieldX />}{' '}
                            {v.verdict.verdict === 'pass' ? 'kabul' : v.verdict.verdict === 'needs_evidence' ? 'kanıt eksik' : 'düzeltme'}
                          </span>
                        ) : null}
                      </>
                    );
                  })()}
                  {t.comments > 0 && (
                    <span className="muted with-icon">
                      <MessageSquare /> {t.comments}
                    </span>
                  )}
                  <span className="muted">{t.createdBy === 'manager' ? 'yönetici' : t.createdBy === 'user' ? 'sen' : t.createdBy}</span>
                </div>
              </div>
            ))}
            {list.length > (limit[col.id] ?? PAGE) && (
              <button className="more" onClick={() => setLimit({ ...limit, [col.id]: (limit[col.id] ?? PAGE) + PAGE })}>
                {list.length - (limit[col.id] ?? PAGE)} kart daha — göster
              </button>
            )}
          </div>
        );
      })}
      {editing && <TaskDialog projectId={projectId} task={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TaskDialog({ projectId, task, onClose }: { projectId: string; task: Task | null; onClose: () => void }) {
  const [title, setTitle] = useState(task?.title ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? 'normal');
  const [status, setStatus] = useState<TaskStatus>(task?.status ?? 'todo');
  const [error, setError] = useState<string | null>(null);
  const [comments, setComments] = useState<TaskComment[]>([]);
  const confirm = useConfirm();
  const [comment, setComment] = useState('');
  const loadComments = () =>
    task ? api<TaskComment[]>('GET', `/projects/${projectId}/tasks/${task.id}/comments`).then(setComments).catch(() => {}) : undefined;
  useEffect(() => {
    void loadComments();
  }, [task?.id, task?.comments]);

  const run = (fn: () => Promise<unknown>) => fn().then(onClose).catch((e) => setError(e.message));
  const body = { title, description, priority, status };

  return (
    <Modal title={task ? `Görev #${task.id}` : 'Yeni görev'} onClose={onClose} wide>
      <div className="form">
        <label>
          Başlık
          <input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
        </label>
        <label>
          Açıklama / kabul kriterleri
          <textarea rows={8} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <div className="row">
          <label>
            Öncelik
            <select value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
              {(Object.keys(PRIORITY_LABEL) as TaskPriority[]).map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABEL[p]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Durum
            <select value={status} onChange={(e) => setStatus(e.target.value as TaskStatus)}>
              {COLUMNS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {task && (
          <div className="comments">
            <div className="muted small">Yorumlar — iki ajan da okur ve yazar (kanban_comment)</div>
            {comments.map((c) => (
              <div key={c.id} className={`comment by-${c.author}`}>
                <div className="muted small">
                  <b>{c.author === 'manager' ? 'Yönetici' : c.author === 'developer' ? 'Yazılımcı' : 'Sen'}</b> · {timeOf(c.ts)}
                </div>
                <Markdown text={c.text} />
              </div>
            ))}
            <div className="row">
              <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Yorum ekle (yöneticiye de not düşülür)" style={{ flex: 1 }} />
              <button
                disabled={!comment.trim()}
                onClick={async () => {
                  await api('POST', `/projects/${projectId}/tasks/${task.id}/comments`, { text: comment });
                  setComment('');
                  void loadComments();
                }}
              >
                Ekle
              </button>
            </div>
          </div>
        )}
        {error && <div className="error">{error}</div>}
        <div className="row end">
          {task && (
            <>
              <button
                className="danger"
                onClick={async () =>
                  (await confirm({ title: `#${task.id} silinsin mi?`, description: task.title, confirmLabel: 'Görevi sil', destructive: true })) &&
                  run(() => api('DELETE', `/projects/${projectId}/tasks/${task.id}`))
                }
              >
                Sil
              </button>
              <button
                title="Görevi açıklamasıyla birlikte doğrudan yazılımcıya gönder"
                onClick={() => run(() => api('POST', `/projects/${projectId}/tasks/${task.id}/dispatch`))}
              >
                Yazılımcıya gönder
              </button>
            </>
          )}
          <span className="spacer" />
          <button onClick={onClose}>Vazgeç</button>
          <button
            className="primary"
            disabled={!title.trim()}
            onClick={() =>
              run(() => (task ? api('PATCH', `/projects/${projectId}/tasks/${task.id}`, body) : api('POST', `/projects/${projectId}/tasks`, body)))
            }
          >
            Kaydet
          </button>
        </div>
      </div>
    </Modal>
  );
}
