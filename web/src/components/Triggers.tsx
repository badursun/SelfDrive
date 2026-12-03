import { useState } from 'react';
import { TRIGGER_EVENTS, type Role, type Trigger, type TriggerEvent } from '../../../server/types.ts';
import { api } from '../api.ts';
import { Trash2 } from 'lucide-react';

const EVENT_LABEL: Record<TriggerEvent, string> = {
  developer_turn_end: 'Yazılımcı turu bitirince',
  developer_report: 'Yazılımcı rapor verince',
  developer_question: 'Yazılımcı soru sorunca',
  manager_turn_end: 'Yönetici turu bitirince',
  task_status: 'Görev durumu değişince',
  heartbeat: 'Her heartbeat’te',
  compact: 'Context sıkıştırılınca',
};

export function Triggers({ projectId, triggers }: { projectId: string; triggers: Trigger[] }) {
  const [event, setEvent] = useState<TriggerEvent>('developer_report');
  const [target, setTarget] = useState<Role>('developer');
  const [match, setMatch] = useState('');
  const [message, setMessage] = useState('');

  const add = async () => {
    await api('POST', `/projects/${projectId}/triggers`, { event, target, match, message });
    setMessage('');
    setMatch('');
  };

  return (
    <div className="triggers">
      <p className="muted">
        Tetikleyiciler kalıcı kurallardır: olay olunca seçilen ajana mesaj gönderilir. Yönetici de MCP üzerinden (<code>trigger_add</code>) kendi kurallarını
        yazabilir. Yalnızca otopilot açıkken çalışırlar.
      </p>
      {triggers.map((t) => (
        <div key={t.id} className={`trigger ${t.enabled ? '' : 'off'}`}>
          <label className="check">
            <input type="checkbox" checked={t.enabled} onChange={(e) => api('PATCH', `/projects/${projectId}/triggers/${t.id}`, { enabled: e.target.checked })} />#
            {t.id}
          </label>
          <span>
            <b>{EVENT_LABEL[t.event]}</b>
            {t.match && (
              <>
                {' '}
                eşleşirse <code>/{t.match}/</code>
              </>
            )}{' '}
            → <b>{t.target === 'manager' ? 'yöneticiye' : 'yazılımcıya'}</b>: {t.message}
          </span>
          <span className="muted">{t.createdBy === 'manager' ? 'yönetici yazdı' : 'sen'}</span>
          <button className="ghost danger" onClick={() => api('DELETE', `/projects/${projectId}/triggers/${t.id}`)}>
            <Trash2 />
          </button>
        </div>
      ))}
      <div className="trigger-form">
        <select value={event} onChange={(e) => setEvent(e.target.value as TriggerEvent)}>
          {TRIGGER_EVENTS.map((e) => (
            <option key={e} value={e}>
              {EVENT_LABEL[e]}
            </option>
          ))}
        </select>
        <input value={match} onChange={(e) => setMatch(e.target.value)} placeholder="eşleşme (regex, isteğe bağlı)" />
        <select value={target} onChange={(e) => setTarget(e.target.value as Role)}>
          <option value="developer">yazılımcıya</option>
          <option value="manager">yöneticiye</option>
        </select>
        <input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="gönderilecek mesaj" style={{ flex: 2 }} />
        <button className="primary" disabled={!message.trim()} onClick={add}>
          Ekle
        </button>
      </div>
    </div>
  );
}
