import { useEffect, useRef, useState } from 'react';
import type { AgentMessage, Party } from '../../../server/types.ts';
import { Markdown, timeOf } from './bits.tsx';
import { ArrowRight } from 'lucide-react';
import { t } from '../i18n.tsx';

const WHO: Record<Party, string> = { manager: t('Yönetici'), developer: t('Yazılımcı'), auditor: t('Denetçi'), user: t('Sen'), system: 'SelfDrive' };
const KIND: Record<string, string> = {
  task: t('görev'),
  request: t('istek'),
  question: t('soru'),
  answer: t('cevap'),
  note: t('not'),
  report: t('rapor'),
  system: t('sistem'),
  user: t('mesaj'),
};

/** The mailbox between the agents: every message, who sent it, and whether it reached the recipient yet. */
export function Messages({ messages }: { messages: AgentMessage[] }) {
  const [filter, setFilter] = useState<'all' | 'agents' | 'pending'>('all');
  const ref = useRef<HTMLDivElement>(null);
  const list = messages.filter((m) =>
    filter === 'pending' ? m.status === 'pending' : filter === 'agents' ? m.sender !== 'system' && m.sender !== 'user' : true,
  );
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [list.length]);

  return (
    <div className="messages">
      <div className="seg small">
        <button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>
          {t('Hepsi')}
        </button>
        <button className={filter === 'agents' ? 'active' : ''} onClick={() => setFilter('agents')}>
          {t('Ajanlar arası')}
        </button>
        <button className={filter === 'pending' ? 'active' : ''} onClick={() => setFilter('pending')}>
          {t('Bekleyen')}
        </button>
      </div>
      <div className="msg-list" ref={ref}>
        {list.length === 0 && <div className="muted center">{t('Mesaj yok.')}</div>}
        {list.map((m) => (
          <div key={m.id} className={`mbox from-${m.sender} ${m.status}`}>
            <div className="mbox-head">
              <b>{WHO[m.sender]}</b>
              <ArrowRight className="muted" />
              <b>{WHO[m.recipient]}</b>
              <span className={`chip k-${m.kind}`}>{KIND[m.kind] ?? m.kind}</span>
              {m.taskId && <span className="chip">#{m.taskId}</span>}
              <span className="spacer" />
              <span className={`muted small ${m.status === 'pending' ? 'warn-text' : ''}`}>
                {m.status === 'pending' ? (m.wake ? t('bekliyor') : t('sonraki turda iletilecek')) : t('iletildi {time}', { time: m.deliveredAt ? timeOf(m.deliveredAt) : '' })}
              </span>
              <span className="muted small">#{m.id} · {timeOf(m.createdAt)}</span>
            </div>
            <Markdown text={m.text} />
          </div>
        ))}
      </div>
    </div>
  );
}
