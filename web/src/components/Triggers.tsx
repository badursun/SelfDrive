import { useState } from 'react';
import { TRIGGER_EVENTS, type Role, type Trigger, type TriggerEvent } from '../../../server/types.ts';
import { api } from '../api.ts';
import { Trash2 } from 'lucide-react';
import { t, tx } from '../i18n.tsx';

const EVENT_LABEL: Record<TriggerEvent, string> = {
  developer_turn_end: t('Yazılımcı turu bitirince'),
  developer_report: t('Yazılımcı rapor verince'),
  developer_question: t('Yazılımcı soru sorunca'),
  manager_turn_end: t('Yönetici turu bitirince'),
  task_status: t('Görev durumu değişince'),
  heartbeat: t('Her heartbeat’te'),
  compact: t('Context sıkıştırılınca'),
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
        {tx(
          'Tetikleyiciler kalıcı kurallardır: olay olunca seçilen ajana mesaj gönderilir. Yönetici de MCP üzerinden (<code>{tool}</code>) kendi kurallarını yazabilir. Yalnızca otopilot açıkken çalışırlar.',
          { tool: 'trigger_add' },
        )}
      </p>
      {triggers.map((tg) => (
        <div key={tg.id} className={`trigger ${tg.enabled ? '' : 'off'}`}>
          <label className="check">
            <input type="checkbox" checked={tg.enabled} onChange={(e) => api('PATCH', `/projects/${projectId}/triggers/${tg.id}`, { enabled: e.target.checked })} />#
            {tg.id}
          </label>
          <span>
            {tg.match
              ? tx('<b>{event}</b> eşleşirse <code>/{match}/</code> → <b>{target}</b>:', {
                  event: EVENT_LABEL[tg.event],
                  match: tg.match,
                  target: tg.target === 'manager' ? t('yöneticiye') : t('yazılımcıya'),
                })
              : tx('<b>{event}</b> → <b>{target}</b>:', { event: EVENT_LABEL[tg.event], target: tg.target === 'manager' ? t('yöneticiye') : t('yazılımcıya') })}{' '}
            {tg.message}
          </span>
          <span className="muted">{tg.createdBy === 'manager' ? t('yönetici yazdı') : t('sen')}</span>
          <button className="ghost danger" onClick={() => api('DELETE', `/projects/${projectId}/triggers/${tg.id}`)}>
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
        <input value={match} onChange={(e) => setMatch(e.target.value)} placeholder={t('eşleşme (regex, isteğe bağlı)')} />
        <select value={target} onChange={(e) => setTarget(e.target.value as Role)}>
          <option value="developer">{t('yazılımcıya')}</option>
          <option value="manager">{t('yöneticiye')}</option>
        </select>
        <input value={message} onChange={(e) => setMessage(e.target.value)} placeholder={t('gönderilecek mesaj')} style={{ flex: 2 }} />
        <button className="primary" disabled={!message.trim()} onClick={add}>
          {t('Ekle')}
        </button>
      </div>
    </div>
  );
}
