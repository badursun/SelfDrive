import { useCallback, useEffect, useState } from 'react';
import { Archive, CheckCircle2, CircleHelp, CornerDownRight, GitBranch, Inbox, Mail, Monitor, Plus, RotateCcw, Search, Send } from 'lucide-react';
import type { Project, Role } from '../../../server/types.ts';
import { api, onMessage } from '../api.ts';

type Sender = Role | 'user' | 'system';
interface Item {
  id: string;
  threadId: string;
  fromNode: string;
  fromName: string;
  fromRole: Sender;
  toRole: Role | null;
  kind: 'message' | 'request' | 'reply' | 'event' | 'close' | 'reopen';
  text: string;
  ts: number;
  pending?: boolean;
}
interface Thread {
  id: string;
  subject: string;
  status: 'open' | 'closed';
  waitingOn: string | null;
  openedName: string;
  openedRole: Sender;
  branch: string | null;
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
  closedBy: string | null;
  last?: Item | null;
  count?: number;
  items?: Item[];
}
interface ListRes {
  threads: Thread[];
  counts: { open: number; closed: number; waitingHere: number };
  me: string;
}

const ROLE_TR: Record<string, string> = { manager: 'Yönetici', developer: 'Yazılımcı', auditor: 'Denetçi', user: 'Sen', system: 'SelfDrive' };
const KIND = {
  message: { icon: Mail, tr: 'mesaj' },
  request: { icon: CircleHelp, tr: 'istek' },
  reply: { icon: CornerDownRight, tr: 'yanıt' },
  event: { icon: GitBranch, tr: 'git' },
  close: { icon: CheckCircle2, tr: 'kapandı' },
  reopen: { icon: RotateCcw, tr: 'yeniden açıldı' },
} as const;
const ago = (t: number) => {
  const s = (Date.now() - t) / 1000;
  return s < 60 ? 'az önce' : s < 3600 ? `${Math.floor(s / 60)} dk` : s < 86400 ? `${Math.floor(s / 3600)} sa` : new Date(t).toLocaleDateString('tr-TR', { day: '2-digit', month: 'short' });
};

/** Who is waiting: this machine, the other one, or nobody. */
const Waiting = ({ t, me, peer }: { t: Thread; me: string; peer: string }) =>
  t.status === 'closed' ? null : t.waitingOn === me ? (
    <span className="mb-wait here" title="Bu makinenin yanıtı bekleniyor">
      yanıt bekleniyor: burada
    </span>
  ) : t.waitingOn ? (
    <span className="mb-wait there" title={`${peer} yanıtlayacak`}>
      {peer} yanıtlayacak
    </span>
  ) : null;

/** The shared project's mailbox: threads with the other machine, an archive one click away, a timeline per thread. */
export function SharedMailbox({ project, peerName }: { project: Project; peerName: string }) {
  const [list, setList] = useState<ListRes | null>(null);
  const [archive, setArchive] = useState(false);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [thread, setThread] = useState<Thread | null>(null);
  const [composing, setComposing] = useState(false);

  const loadList = useCallback(
    () =>
      api<ListRes>('GET', `/projects/${project.id}/mail?${new URLSearchParams({ ...(archive ? { closed: '1' } : {}), ...(q.trim() ? { q: q.trim() } : {}) })}`)
        .then(setList)
        .catch(() => {}),
    [project.id, archive, q],
  );
  const loadThread = useCallback(
    () => (sel ? api<Thread>('GET', `/projects/${project.id}/mail/thread/${sel}`).then(setThread).catch(() => setThread(null)) : setThread(null)),
    [project.id, sel],
  );
  useEffect(() => void loadList(), [loadList]);
  useEffect(() => void loadThread(), [loadThread]);
  useEffect(
    () =>
      onMessage((m) => {
        if (m.type === 'mail' && m.projectId === project.id) {
          void loadList();
          void loadThread();
        }
      }),
    [project.id, loadList, loadThread],
  );
  // pick the most recent thread when nothing is selected
  useEffect(() => {
    if (!sel && !composing && list?.threads.length) setSel(list.threads[0].id);
  }, [list]);

  const me = list?.me ?? '';
  return (
    <div className="mbox">
      <aside className="mbox-side">
        <div className="mbox-tools">
          <span className="fx-filter">
            <Search />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={archive ? 'arşivde ara…' : 'konularda ara…'} />
          </span>
          <button className="ghost icon" title="Yeni konu" onClick={() => (setComposing(true), setSel(null))}>
            <Plus />
          </button>
        </div>
        <div className="mbox-scope">
          <button className={!archive ? 'on' : ''} onClick={() => (setArchive(false), setSel(null))}>
            <Inbox /> Açık {list && <span>{list.counts.open}</span>}
          </button>
          <button className={archive ? 'on' : ''} onClick={() => (setArchive(true), setSel(null))}>
            <Archive /> Arşiv {list && <span>{list.counts.closed}</span>}
          </button>
        </div>
        <ul className="mbox-list">
          {list && !list.threads.length && (
            <li className="mbox-empty">{q ? 'Eşleşen konu yok.' : archive ? 'Arşiv boş.' : `${peerName} ile açık konu yok. Ajanlar ya da sen bir konu açınca burada görünür.`}</li>
          )}
          {list?.threads.map((t) => (
            <li key={t.id} className={`mbox-t ${sel === t.id ? 'sel' : ''} ${t.waitingOn === me && t.status === 'open' ? 'mine' : ''}`} onClick={() => (setSel(t.id), setComposing(false))}>
              <div className="mbox-t-head">
                {t.branch ? <GitBranch className="mbox-ic" /> : <Mail className="mbox-ic" />}
                <b>{t.subject}</b>
                <span className="muted small">{ago(t.updatedAt)}</span>
              </div>
              {t.last && (
                <div className="mbox-t-last small muted">
                  {t.last.fromName} · {ROLE_TR[t.last.fromRole] ?? t.last.fromRole}: {t.last.text}
                </div>
              )}
              <div className="mbox-t-foot">
                <Waiting t={t} me={me} peer={peerName} />
                {t.status === 'closed' && <span className="small muted">kapandı · {t.closedBy}</span>}
              </div>
            </li>
          ))}
        </ul>
      </aside>
      <section className="mbox-main">
        {composing ? (
          <Composer project={project} peerName={peerName} onSent={(id) => (setComposing(false), setArchive(false), setSel(id))} />
        ) : thread ? (
          <ThreadView project={project} t={thread} me={me} peerName={peerName} />
        ) : (
          <div className="mbox-empty pad">Soldan bir konu seç ya da + ile yeni konu aç.</div>
        )}
      </section>
    </div>
  );
}

function ThreadView({ project, t, me, peerName }: { project: Project; t: Thread; me: string; peerName: string }) {
  const act = (kind: 'close' | 'reopen') => api('POST', `/projects/${project.id}/mail`, { threadId: t.id, kind, text: '' });
  return (
    <div className="mbox-thread">
      <div className="mbox-th-head">
        <div>
          <b>{t.subject}</b>
          <div className="small muted">
            {t.openedName} · {ROLE_TR[t.openedRole] ?? t.openedRole} açtı · {ago(t.createdAt)}
            {t.branch && (
              <>
                {' · '}
                <code>sd/{t.branch}</code>
              </>
            )}
          </div>
        </div>
        <span className="spacer" />
        <Waiting t={t} me={me} peer={peerName} />
        {t.status === 'open' ? (
          <button className="small-btn with-icon" onClick={() => void act('close')} title="Konu tamamlandı: arşive taşı (iki makinede de)">
            <CheckCircle2 /> Kapat
          </button>
        ) : (
          <button className="small-btn with-icon" onClick={() => void act('reopen')}>
            <RotateCcw /> Yeniden aç
          </button>
        )}
      </div>
      <div className="mbox-timeline">
        {t.items?.map((it) => {
          const K = KIND[it.kind];
          const here = it.fromNode === me;
          return (
            <div key={it.id} className={`mbox-it k-${it.kind} ${here ? 'here' : 'there'}`}>
              <K.icon className="mbox-it-ic" />
              <div className="mbox-it-body">
                <div className="mbox-it-meta small">
                  <span className="mbox-who">
                    <Monitor /> {it.fromName}
                  </span>
                  <span className={`role-chip r-${it.fromRole}`}>{ROLE_TR[it.fromRole] ?? it.fromRole}</span>
                  {it.toRole && (
                    <>
                      <span className="muted">→</span>
                      <span className={`role-chip r-${it.toRole}`}>{ROLE_TR[it.toRole]}</span>
                    </>
                  )}
                  {it.pending && (
                    <span className="mb-wait here" title="Diğer makine kapalıydı; açılınca kendiliğinden gönderilecek">
                      gönderilmeyi bekliyor
                    </span>
                  )}
                  <span className="muted">
                    {K.tr} · {new Date(it.ts).toLocaleString('tr-TR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                {it.kind !== 'close' && it.kind !== 'reopen' ? <div className="mbox-it-text">{it.text}</div> : <div className="small muted">{it.text}</div>}
              </div>
            </div>
          );
        })}
      </div>
      <Composer project={project} peerName={peerName} threadId={t.id} defaultTo={t.items?.slice().reverse().find((i) => i.fromNode !== me && i.fromRole !== 'system' && i.fromRole !== 'user')?.fromRole as Role | undefined} />
    </div>
  );
}

function Composer({ project, peerName, threadId, defaultTo, onSent }: { project: Project; peerName: string; threadId?: string; defaultTo?: Role; onSent?: (threadId: string) => void }) {
  const [to, setTo] = useState<Role>(defaultTo ?? 'manager');
  const [kind, setKind] = useState<'message' | 'request'>('message');
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const send = async () => {
    setErr(null);
    try {
      const r = await api<{ thread: { id: string }; delivered: boolean }>('POST', `/projects/${project.id}/mail`, {
        threadId,
        subject: threadId ? undefined : subject,
        toRole: to,
        kind: threadId && kind === 'message' ? 'reply' : kind,
        text,
      });
      setText('');
      setSubject('');
      if (!r.delivered) setErr(`${peerName} şu an ulaşılamıyor; mesaj burada kaydedildi.`);
      onSent?.(r.thread.id);
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <div className={`mbox-compose ${threadId ? '' : 'new'}`}>
      {!threadId && <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Konu (ör. Login API'sindeki değişiklik)" autoFocus />}
      <div className="mbox-compose-row small">
        <span className="muted">Kime:</span>
        <select value={to} onChange={(e) => setTo(e.target.value as Role)}>
          {(['manager', 'developer', 'auditor'] as Role[]).map((r) => (
            <option key={r} value={r}>
              {peerName} · {ROLE_TR[r]}
            </option>
          ))}
        </select>
        <div className="seg small">
          <button className={kind === 'message' ? 'active' : ''} onClick={() => setKind('message')}>
            {threadId ? 'Yanıt' : 'Mesaj'}
          </button>
          <button className={kind === 'request' ? 'active' : ''} onClick={() => setKind('request')} title="Karşı taraftan bir şey yapmasını ister; yanıtı beklenir">
            İstek
          </button>
        </div>
      </div>
      <div className="mbox-compose-row">
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={threadId ? 2 : 4} placeholder={threadId ? 'Yanıt yaz…' : 'Ne istiyorsun, ne oldu?'} onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && void send()} />
        <button className="primary icon-btn" disabled={!text.trim() || (!threadId && !subject.trim())} onClick={() => void send()} title="Gönder (⌘↵)">
          <Send />
        </button>
      </div>
      {err && <div className="small warn-text">{err}</div>}
    </div>
  );
}
