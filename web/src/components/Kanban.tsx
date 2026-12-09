import React, { useEffect, useState } from 'react';
import type { Evidence, ProjectSettings, Task, TaskComment, TaskHistoryItem, TaskPriority, TaskStatus, Verdict } from '../../../server/types.ts';
import { phaseOf, phaseStatus, type PhaseInfo } from '../../../server/phases.ts';
import { useNarrow } from '../narrow.ts';
import { api } from '../api.ts';
import { Markdown, Modal, timeOf } from './bits.tsx';
import { useConfirm } from './ui.tsx';
import { History, ListChecks, Loader2, MessageSquare, Pencil, Plus, ShieldCheck, ShieldX } from 'lucide-react';
import { t, tx } from '../i18n.tsx';

const COLUMNS: { id: TaskStatus; label: string }[] = [
  { id: 'backlog', label: t('Backlog') },
  { id: 'todo', label: t('Yapılacak') },
  { id: 'in_progress', label: t('Yapılıyor') },
  { id: 'review', label: t('İncelemede') },
  { id: 'blocked', label: t('Engelli') },
  { id: 'done', label: t('Bitti') },
];
const PAGE = 100;
const PRIORITY_LABEL: Record<TaskPriority, string> = { low: t('düşük'), normal: t('normal'), high: t('yüksek'), urgent: t('acil') };

/** Acceptance criteria are the "- [ ] …" lines of a description. */
const criteriaCount = (d: string) => d.split('\n').filter((l) => /^\s*[-*]\s*\[[ xX]\]\s+\S/.test(l)).length;

const EMPTY_COL: Record<TaskStatus, string> = {
  backlog: t('Backlog boş. Sonraki fazların görevleri burada bekler.'),
  todo: t('Yapılacak görev yok. Yönetici sıradakileri buraya taşır.'),
  in_progress: t('Şu an üzerinde çalışılan görev yok.'),
  review: t('İncelemede bekleyen görev yok.'),
  blocked: t('Engelli görev yok.'),
  done: t('Henüz biten görev yok.'),
};

export function Kanban({
  projectId,
  tasks,
  evidence = [],
  verifying = [],
  active = null,
  working = false,
  settings,
}: {
  projectId: string;
  tasks: Task[];
  evidence?: Evidence[];
  verifying?: { taskId: number; step: string }[];
  /** The task the developer is on (filled card); `working` while its turn runs. */
  active?: number | null;
  working?: boolean;
  /** For the phase strip's WIP / phase-advance controls (omitted in places that only show the board). */
  settings?: ProjectSettings;
}) {
  // After a daemon restart the dispatch is not remembered: if the developer works and only one task is in progress, it is that one.
  const inProgress = tasks.filter((t) => t.status === 'in_progress');
  const activeId = active ?? (working && inProgress.length === 1 ? inProgress[0].id : null);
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
  // Sent back by verification (fail / evidence missing), per task.
  const rework = new Map<number, number>();
  for (const e of evidence)
    if (e.taskId != null && e.kind === 'verdict' && ['fail', 'needs_evidence'].includes((e.data as Verdict)?.verdict)) rework.set(e.taskId, (rework.get(e.taskId) ?? 0) + 1);
  const [phase, setPhase] = useState<string | null>(null);
  // Phone: one column at a time, picked from a row of chips (six side-by-side columns do not fit).
  const narrow = useNarrow();
  const shown = phase ? tasks.filter((t) => phaseOf(t.title) === phase) : tasks;
  const [mcolPick, setMcol] = useState<TaskStatus | null>(null);
  // until the user picks one: the first column with work in it (doing → review → todo → blocked)
  const mcol: TaskStatus =
    mcolPick ?? (['in_progress', 'review', 'todo', 'blocked', 'backlog', 'done'] as TaskStatus[]).find((c) => shown.some((t) => t.status === c)) ?? 'todo';
  const ph = phaseStatus(tasks);
  const wip = settings?.wipLimit ?? 0;
  const saveSettings = (patch: Partial<ProjectSettings>) =>
    settings && api('PATCH', `/projects/${projectId}`, { settings: { ...settings, ...patch } });

  return (
    <div className="kanban-wrap">
      {(ph.phases.length > 0 || settings) && (
        <div className="phase-strip">
          {ph.phases.length > 0 && <PhaseTrack phases={ph.phases} current={ph.current?.phase ?? null} next={ph.next?.phase ?? null} selected={phase} onSelect={setPhase} />}
          {phase && (
            <button className="ghost small" onClick={() => setPhase(null)} title={t('Süzmeyi kaldır')}>
              {phase} ✕
            </button>
          )}
          {ph.phases.length === 0 && <span className="spacer" />}
          {settings && (
            <>
              <label className="strip-ctl" title={t('Yazılımcının aynı anda yapabileceği görev sayısı; yönetici fazlasını gönderemez')}>
                WIP
                <select value={wip} onChange={(e) => saveSettings({ wipLimit: Number(e.target.value) })}>
                  {[1, 2, 3, 0].map((n) => (
                    <option key={n} value={n}>
                      {n || t('sınırsız')}
                    </option>
                  ))}
                </select>
              </label>
              <label
                className="strip-ctl"
                title={settings.fullAuto ? t('Tam otomatik açıkken sıradaki faza kendiliğinden geçilir') : t('Mevcut fazda yapılacak iş kalmayınca sıradaki faza nasıl geçilsin')}
              >
                {t('Faz geçişi')}
                {/* full-auto: nobody is there to ask, so the next phase always starts by itself */}
                <select value={settings.fullAuto ? 'auto' : settings.phaseAdvance} disabled={settings.fullAuto} onChange={(e) => saveSettings({ phaseAdvance: e.target.value as 'ask' | 'auto' })}>
                  <option value="ask">{t('bana sor')}</option>
                  <option value="auto">{t('otomatik')}</option>
                </select>
              </label>
            </>
          )}
        </div>
      )}
    {narrow && (
      <div className="m-cols" role="tablist">
        {COLUMNS.map((c) => (
          <button key={c.id} className={`m-col-chip c-${c.id} ${mcol === c.id ? 'on' : ''}`} onClick={() => setMcol(c.id)}>
            {c.label} <span>{shown.filter((t) => t.status === c.id).length}</span>
          </button>
        ))}
      </div>
    )}
    <div className={`kanban ${narrow ? 'one' : ''}`}>
      {COLUMNS.filter((c) => !narrow || c.id === mcol).map((col) => {
        const list = shown.filter((t) => t.status === col.id);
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
              {col.label}{' '}
              {col.id === 'in_progress' && wip > 0 ? (
                <span className={list.length > wip ? 'wip-over' : 'muted'} title={t('WIP sınırı {n}', { n: wip })}>
                  {list.length}/{wip}
                </span>
              ) : (
                <span className="muted">{list.length}</span>
              )}
              {col.id === 'todo' && (
                <button className="ghost icon" onClick={() => setEditing('new')} title={t('Görev ekle')}>
                  <Plus />
                </button>
              )}
            </div>
            {!list.length && <div className="col-empty muted small">{EMPTY_COL[col.id]}</div>}
            {list.slice(0, limit[col.id] ?? PAGE).map((task) => (
              <div
                key={task.id}
                className={`card p-${task.priority} ${task.id === activeId && task.status === 'in_progress' ? `active ${working ? 'working' : ''}` : ''}`}
                draggable
                onDragStart={(e) => e.dataTransfer.setData('text/task', String(task.id))}
                onClick={() => setEditing(task)}
                title={task.description}
              >
                <div className="card-title">
                  <span className="muted">#{task.id}</span> {task.title}
                </div>
                <div className="card-meta">
                  {task.priority !== 'normal' && <span className={`chip p-${task.priority}`}>{PRIORITY_LABEL[task.priority]}</span>}
                  {(() => {
                    const total = criteriaCount(task.description);
                    const v = vstate.get(task.id);
                    const step = verifying.find((x) => x.taskId === task.id)?.step;
                    const ok = v?.current && v.verdict ? v.verdict.criteria.filter((c) => c.ok).length : null;
                    return (
                      <>
                        {total > 0 && (
                          <span className={`crit ${ok === total ? 'all' : ''}`} title={t('Kabul kriterleri (doğrulanan / toplam)')}>
                            <ListChecks /> {ok ?? 0}/{total}
                          </span>
                        )}
                        {step ? (
                          <span className="vchip run" title={step}>
                            <Loader2 className="spin" /> {t('kontrol')}
                          </span>
                        ) : v?.current && v.verdict ? (
                          <span className={`vchip ${v.verdict.verdict}`} title={v.verdict.summary}>
                            {v.verdict.verdict === 'pass' ? <ShieldCheck /> : <ShieldX />}{' '}
                            {v.verdict.verdict === 'pass' ? t('kabul') : v.verdict.verdict === 'needs_evidence' ? t('kanıt eksik') : t('düzeltme')}
                          </span>
                        ) : null}
                      </>
                    );
                  })()}
                  {(rework.get(task.id) ?? 0) > 0 && (
                    <span className={`rework ${(rework.get(task.id) ?? 0) >= 3 ? 'hot' : ''}`} title={t('Doğrulamadan {n} kez geri döndü', { n: rework.get(task.id) ?? 0 })}>
                      ↻{rework.get(task.id)}
                    </span>
                  )}
                  {task.comments > 0 && (
                    <span className="muted with-icon">
                      <MessageSquare /> {task.comments}
                    </span>
                  )}
                  <span className="muted">{task.createdBy === 'manager' ? t('yönetici') : task.createdBy === 'user' ? t('sen') : task.createdBy}</span>
                </div>
              </div>
            ))}
            {list.length > (limit[col.id] ?? PAGE) && (
              <button className="more" onClick={() => setLimit({ ...limit, [col.id]: (limit[col.id] ?? PAGE) + PAGE })}>
                {t('{n} kart daha — göster', { n: list.length - (limit[col.id] ?? PAGE) })}
              </button>
            )}
          </div>
        );
      })}
      {editing && <TaskDialog projectId={projectId} task={editing === 'new' ? null : editing} evidence={evidence} onClose={() => setEditing(null)} />}
    </div>
    </div>
  );
}

const ROLE_TR: Record<string, string> = { manager: t('Yönetici'), developer: t('Yazılımcı'), auditor: t('Denetçi'), user: t('Sen'), system: 'SelfDrive' };
export const STATUS_LABEL: Record<string, string> = Object.fromEntries(COLUMNS.map((c) => [c.id, c.label]));
const CHECK = /^(\s*[-*]\s*\[)([ xX])(\]\s+)(.*)$/;

/** The task card: reading first (description rendered, progress and verification at a glance), editing on demand. */
export function TaskDialog({ projectId, task, evidence = [], onClose }: { projectId: string; task: Task | null; evidence?: Evidence[]; onClose: () => void }) {
  const [title, setTitle] = useState(task?.title ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? 'normal');
  const [status, setStatus] = useState<TaskStatus>(task?.status ?? 'todo');
  const [editing, setEditing] = useState(!task);
  const [error, setError] = useState<string | null>(null);
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [history, setHistory] = useState<TaskHistoryItem[]>([]);
  const confirm = useConfirm();
  const [comment, setComment] = useState('');
  const loadComments = () =>
    task ? api<TaskComment[]>('GET', `/projects/${projectId}/tasks/${task.id}/comments`).then(setComments).catch(() => {}) : undefined;
  useEffect(() => {
    void loadComments();
    if (task) api<TaskHistoryItem[]>('GET', `/projects/${projectId}/history?task=${task.id}`).then(setHistory).catch(() => {});
  }, [task?.id, task?.comments, task?.status]);

  const run = (fn: () => Promise<unknown>) => fn().then(onClose).catch((e) => setError(e.message));
  const body = { title, description, priority, status };
  const dirty = !task || title !== task.title || description !== task.description || priority !== task.priority || status !== task.status;

  // "- [ ] item" lines are the acceptance criteria / progress checks.
  const lines = description.split('\n');
  const checks = lines.map((l, i) => ({ i, m: l.match(CHECK) })).filter((x) => x.m) as { i: number; m: RegExpMatchArray }[];
  const done = checks.filter((c) => c.m[2] !== ' ').length;
  const toggle = (i: number) => {
    const next = [...lines];
    next[i] = next[i].replace(CHECK, (_a, p1, x, p3, rest) => `${p1}${x === ' ' ? 'x' : ' '}${p3}${rest}`);
    setDescription(next.join('\n'));
  };
  const verdicts = evidence.filter((e) => e.taskId === task?.id && e.kind === 'verdict');
  const last = verdicts.at(-1)?.data as Verdict | undefined;

  const save = () => run(() => (task ? api('PATCH', `/projects/${projectId}/tasks/${task.id}`, body) : api('POST', `/projects/${projectId}/tasks`, body)));
  const canSave = !!title.trim() && dirty;

  return (
    <Modal
      title={task ? t('Görev #{id}', { id: task.id }) : t('Yeni görev')}
      subtitle={task ? `${STATUS_LABEL[task.status] ?? task.status} · ${PRIORITY_LABEL[task.priority]}` : undefined}
      icon={<ListChecks />}
      size="xl"
      fill
      focusField={editing}
      onClose={onClose}
      onSubmit={() => canSave && save()}
      footerStart={
        <>
          {task && (
            <>
              <button
                className="danger"
                onClick={async () =>
                  (await confirm({ title: t('#{id} silinsin mi?', { id: task.id }), description: task.title, confirmLabel: t('Görevi sil'), destructive: true })) &&
                  run(() => api('DELETE', `/projects/${projectId}/tasks/${task.id}`))
                }
              >
                {t('Sil')}
              </button>
              <button title={t('Görevi açıklamasıyla birlikte doğrudan yazılımcıya gönder')} onClick={() => run(() => api('POST', `/projects/${projectId}/tasks/${task.id}/dispatch`))}>
                {t('Yazılımcıya gönder')}
              </button>
              {!editing && (
                <button className="with-icon" onClick={() => setEditing(true)}>
                  <Pencil /> {t('Düzenle')}
                </button>
              )}
            </>
          )}
          {error && <span className="error">{error}</span>}
        </>
      }
      footer={
        <>
          {task && dirty && <span className="warn-text small">{t('kaydedilmedi')}</span>}
          <button onClick={onClose}>{dirty ? t('Vazgeç') : t('Kapat')}</button>
          <button className="primary" disabled={!canSave} onClick={save}>
            {t('Kaydet')}
          </button>
        </>
      }
    >
      <div className="task-card">
        <div className="tc-main">
          {editing ? (
            <div className="form">
              <label>
                {t('Başlık')}
                <input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
              </label>
              <label>
                {t('Açıklama / kabul kriterleri')} <span className="muted small">{t('— "- [ ] madde" satırları ilerleme kontrolü olur')}</span>
                <textarea rows={18} value={description} onChange={(e) => setDescription(e.target.value)} />
              </label>
            </div>
          ) : (
            <>
              <h2 className="tc-title">{title}</h2>
              <div className="tc-desc">{description.trim() ? <Markdown text={description} /> : <span className="muted">{t('Açıklama yok.')}</span>}</div>
            </>
          )}
          {task && (
            <div className="comments">
              <div className="tc-section-title">
                {t('Yorumlar')} <span className="muted small">{comments.length ? `· ${comments.length} ` : ''}{t('— ajanlar da okur ve yazar')}</span>
              </div>
              {comments.map((c) => (
                <div key={c.id} className={`comment by-${c.author}`}>
                  <div className="comment-head">
                    <span className="comment-who">{ROLE_TR[c.author] ?? c.author}</span>
                    <span className="muted small">{timeOf(c.ts)}</span>
                  </div>
                  <Clamp lines={7}>
                    <Markdown text={c.text} />
                  </Clamp>
                </div>
              ))}
              <div className="row">
                <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder={t('Yorum ekle (yöneticiye de not düşülür)')} style={{ flex: 1 }} />
                <button
                  disabled={!comment.trim()}
                  onClick={async () => {
                    await api('POST', `/projects/${projectId}/tasks/${task.id}/comments`, { text: comment });
                    setComment('');
                    void loadComments();
                  }}
                >
                  {t('Ekle')}
                </button>
              </div>
            </div>
          )}
        </div>

        <aside className="tc-side">
          <div className="tc-fields">
            <label>
              {t('Durum')}
              <select value={status} onChange={(e) => setStatus(e.target.value as TaskStatus)}>
                {COLUMNS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('Öncelik')}
              <select value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
                {(Object.keys(PRIORITY_LABEL) as TaskPriority[]).map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABEL[p]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <section className="tc-box">
            <div className="tc-box-head">
              <ListChecks /> <b>{t('İlerleme')}</b>
              <span className="spacer" />
              {last?.criteria?.length ? (
                <span className={`chip ${last.criteria.every((c) => c.ok) ? 'ok' : ''}`} title={t('Denetçinin son kararında doğruladığı maddeler')}>
                  {t('denetçi {ok}/{total}', { ok: last.criteria.filter((c) => c.ok).length, total: last.criteria.length })}
                </span>
              ) : null}
              {checks.length > 0 && (
                <span className={done === checks.length ? 'ok-text' : 'muted'}>
                  {done}/{checks.length}
                </span>
              )}
            </div>
            {checks.length ? (
              <>
                <div className="tc-progress">
                  <div style={{ width: `${(done / checks.length) * 100}%` }} className={done === checks.length ? 'full' : ''} />
                </div>
                <ul className="tc-checks">
                  {checks.map(({ i, m }) => (
                    <li key={i} className={m[2] !== ' ' ? 'on' : ''} onClick={() => toggle(i)} title={t('İşaretle / kaldır (Kaydet ile saklanır)')}>
                      <input type="checkbox" readOnly checked={m[2] !== ' '} />
                      <span>{m[4]}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <div className="muted small">{t('Kontrol maddesi yok. Açıklamaya "- [ ] madde" satırları eklenince burada görünür.')}</div>
            )}
          </section>

          {last && (
            <section className={`tc-box verdict-${last.verdict}`}>
              <div className="tc-box-head">
                {last.verdict === 'pass' ? <ShieldCheck /> : <ShieldX />}
                <b>{last.verdict === 'pass' ? t('Doğrulandı') : last.verdict === 'fail' ? t('Düzeltme istendi') : t('Kanıt eksik')}</b>
                <span className="spacer" />
                <span className="muted small">{timeOf(verdicts.at(-1)!.ts)}</span>
              </div>
              {last.summary && (
                <Clamp lines={4} className="small tc-verdict-sum">
                  {last.summary}
                </Clamp>
              )}
              {last.criteria?.length > 0 && (
                <ul className="tc-checks verdict">
                  {last.criteria.map((c, i) => (
                    <li key={i} className={c.ok ? 'on' : 'bad'} title={c.note ?? ''}>
                      {c.ok ? <ShieldCheck /> : <ShieldX />}
                      <span>
                        {c.item}
                        {c.note && (
                          <Clamp lines={2} className="muted">
                            {c.note}
                          </Clamp>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {task && history.length > 0 && (
            <section className="tc-box">
              <div className="tc-box-head">
                <History /> <b>{t('Geçmiş')}</b>
              </div>
              <ul className="tc-history">
                {history.slice(0, 30).map((h, i) => (
                  <li key={i}>
                    <span className="muted">{timeOf(h.ts)}</span> <HistoryLine h={h} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          {task && (
            <div className="muted small">
              {t('{who} oluşturdu · {time}', { who: ROLE_TR[task.createdBy] ?? task.createdBy, time: timeOf(task.createdAt) })}
            </div>
          )}
        </aside>
      </div>

    </Modal>
  );
}

/** Long text (comments, verdict notes) shown clamped; a click expands it. */
function Clamp({ children, lines = 6, className = '' }: { children: React.ReactNode; lines?: number; className?: string }) {
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  return (
    <div className={`clamp ${className} ${open ? 'open' : ''}`}>
      <div
        className="clamp-body"
        style={open ? undefined : ({ WebkitLineClamp: lines } as React.CSSProperties)}
        ref={(el) => {
          if (el && !open) {
            const isLong = el.scrollHeight > el.clientHeight + 2;
            if (isLong !== long) setLong(isLong);
          }
        }}
      >
        {children}
      </div>
      {(long || open) && (
        <button className="clamp-more" onClick={() => setOpen(!open)}>
          {open ? t('Daha az göster') : t('Devamını göster')}
        </button>
      )}
    </div>
  );
}

/** One history entry as a sentence: "#12 Yapılıyor → İncelemede · Yazılımcı". */
export function HistoryLine({ h, withTask }: { h: TaskHistoryItem; withTask?: boolean }) {
  const who = ROLE_TR[h.by] ?? h.by;
  const task = withTask ? (
    <b>
      #{h.taskId} {h.title}
    </b>
  ) : null;
  const chip = (cls?: string) => (c: React.ReactNode) => <span className={`st-chip c-${cls}`}>{c}</span>;
  const muted = (c: React.ReactNode) => <span className="muted">{c}</span>;
  switch (h.kind) {
    case 'status':
      return (
        <span>
          {task} <span className={`st-chip c-${h.from}`}>{STATUS_LABEL[h.from ?? ''] ?? h.from}</span> → <span className={`st-chip c-${h.to}`}>{STATUS_LABEL[h.to ?? ''] ?? h.to}</span>{' '}
          <span className="muted">· {who}</span>
        </span>
      );
    case 'created':
      return (
        <span>
          {task} {tx('oluşturuldu <chip>{status}</chip> <muted>· {who}</muted>', { status: STATUS_LABEL[h.to ?? ''] ?? h.to ?? '', who }, { chip: chip(h.to ?? undefined), muted })}
        </span>
      );
    case 'comment':
      return (
        <span>
          {task} <span className="muted">{t('{who} yorum:', { who })}</span> {(h.text ?? '').replace(/\s+/g, ' ').slice(0, 140)}
        </span>
      );
    case 'verdict':
      return (
        <span>
          {task}{' '}
          <span className={`vchip ${h.to}`}>{h.to === 'pass' ? t('kabul') : h.to === 'fail' ? t('düzeltme') : h.to === 'needs_evidence' ? t('kanıt eksik') : t('elle bitti')}</span>{' '}
          <span className="muted">· {who}</span>
          {h.text ? <span className="muted"> — {h.text.replace(/\s+/g, ' ').slice(0, 120)}</span> : null}
        </span>
      );
    case 'edited':
      return (
        <span>
          {task} <span className="muted">{t('düzenlendi ({fields}) · {who}', { fields: h.text ?? '', who })}</span>
        </span>
      );
    case 'deleted':
      return (
        <span>
          {task} <span className="bad-text">{t('silindi')}</span> <span className="muted">· {who}</span>
        </span>
      );
  }
}

/**
 * Phases as one track: a dot per phase, evenly spaced over the full width. Done phases are filled green, the one being
 * worked on is blue, later ones faded; a ring around each dot shows how much of that phase is done. Hover for details,
 * click to filter the board.
 */
function PhaseTrack({
  phases,
  current,
  next,
  selected,
  onSelect,
}: {
  phases: PhaseInfo[];
  current: string | null;
  next: string | null;
  selected: string | null;
  onSelect: (p: string | null) => void;
}) {
  const n = phases.length;
  const curIdx = phases.findIndex((p) => p.phase === current);
  // Progress along the track: every done phase, plus the share of the current one.
  const cur = curIdx >= 0 ? phases[curIdx] : null;
  const fill = n <= 1 ? (cur ? cur.done / Math.max(1, cur.total) : 1) * 100 : ((curIdx >= 0 ? curIdx + (cur ? cur.done / Math.max(1, cur.total) : 0) : n - 1) / (n - 1)) * 100;
  const R = 7;
  const C = 2 * Math.PI * R;
  return (
    <div className="phase-track" role="list" aria-label={t('Fazlar')}>
      <div className="pt-rail" />
      <div className="pt-fill" style={{ width: `${Math.min(100, fill)}%` }} />
      {phases.map((p, i) => {
        const pct = p.done / Math.max(1, p.total);
        const state = pct >= 1 ? 'done' : p.phase === current ? 'current' : curIdx >= 0 && i < curIdx ? 'partial' : 'todo';
        const left = n === 1 ? 50 : (i / (n - 1)) * 100;
        return (
          <button
            key={p.phase}
            role="listitem"
            className={`pt-node ${state} ${selected === p.phase ? 'sel' : ''}`}
            style={{ left: `${left}%` }}
            onClick={() => onSelect(selected === p.phase ? null : p.phase)}
            title={[
              p.phase === current ? t('{phase} · şu anki faz', { phase: p.phase }) : p.phase === next ? t('{phase} · sıradaki faz', { phase: p.phase }) : p.phase,
              t('{done}/{total} bitti (%{pct})', { done: p.done, total: p.total, pct: Math.round(pct * 100) }),
              t("{active} aktif · {blocked} engelli · {backlog} backlog'da", { active: p.active, blocked: p.blocked, backlog: p.backlog }),
              t('Tıkla: panoyu bu faza süz'),
            ].join('\n')}
          >
            <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden>
              <circle cx="10" cy="10" r={R} className="pt-ring-bg" />
              {pct > 0 && <circle cx="10" cy="10" r={R} className="pt-ring" strokeDasharray={`${C * pct} ${C}`} transform="rotate(-90 10 10)" />}
              <circle cx="10" cy="10" r="3.6" className="pt-dot" />
            </svg>
            {(p.phase === current || selected === p.phase || i === 0 || i === n - 1) && <span className="pt-label">{p.phase}</span>}
          </button>
        );
      })}
    </div>
  );
}
