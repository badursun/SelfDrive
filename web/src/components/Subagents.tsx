import { useEffect, useState } from 'react';
import { Group, Panel, Separator } from 'react-resizable-panels';
import type { ChatItem, Subagent } from '../../../server/types.ts';
import { api } from '../api.ts';
import { ChatList } from './ManagerChat.tsx';
import { timeOf } from './bits.tsx';
import { t } from '../i18n.tsx';

const ROLE: Record<string, string> = { manager: t('Yönetici'), developer: t('Yazılımcı') };

export function Subagents({ projectId, subagents }: { projectId: string; subagents: Subagent[] }) {
  const sorted = [...subagents].sort((a, b) => b.startedAt - a.startedAt);
  const [sel, setSel] = useState<string | null>(null);
  const current = sorted.find((s) => s.id === sel) ?? null;
  const [items, setItems] = useState<ChatItem[]>([]);

  useEffect(() => {
    if (!current) return setItems([]);
    let alive = true;
    const load = () =>
      api<ChatItem[]>('GET', `/projects/${projectId}/subagents/${encodeURIComponent(current.id)}/transcript`)
        .then((x) => alive && setItems(x))
        .catch(() => {});
    void load();
    // Follow a running subagent live.
    const timer = current.status === 'running' ? setInterval(load, 2500) : null;
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
    };
  }, [current?.id, current?.status, current?.toolCalls, projectId]);

  if (!sorted.length)
    return (
      <div className="muted center">
        {t('Henüz subagent yok. Yazılımcı ya da yönetici alt ajan açtığında burada canlı görünür; diğer ajana da bildirilir.')}
      </div>
    );

  return (
    <Group orientation="horizontal" className="fill">
      <Panel id="sub-list" defaultSize="38" minSize={220}>
        <ul className="sub-list">
          {sorted.map((s) => (
            <li key={s.id} className={`${s.id === sel ? 'sel' : ''} st-${s.status}`} onClick={() => setSel(s.id)}>
              <div className="row">
                <span className={`dot s-${s.status === 'running' ? 'working' : s.status === 'done' ? 'idle' : 'error'}`} />
                <b>{s.agentType}</b>
                <span className="muted small">{ROLE[s.role]}</span>
                <span className="spacer" />
                <span className="muted small">{timeOf(s.startedAt)}</span>
              </div>
              <div className="sub-desc">{s.description || s.prompt.slice(0, 140) || t('(açıklama yok)')}</div>
              <div className="muted small">
                {s.status === 'running' ? t('çalışıyor') : s.status === 'done' ? t('bitti') : t('durdu')} · {t('{n} araç çağrısı', { n: s.toolCalls })}
                {s.lastTool ? ` · ${t('son: {tool}', { tool: s.lastTool })}` : ''}
              </div>
            </li>
          ))}
        </ul>
      </Panel>
      <Separator className="sep vertical" />
      <Panel id="sub-detail" minSize={260}>
        {current ? (
          <div className="sub-detail">
            <div className="sub-head">
              <b>{current.agentType}</b> · {ROLE[current.role]} · <code>{current.id}</code>
              {current.status === 'running' && <span className="chip live">{t('canlı')}</span>}
            </div>
            {current.lastMessage && (
              <details className="sub-result" open>
                <summary>{t('Sonuç')}</summary>
                <pre>{current.lastMessage}</pre>
              </details>
            )}
            <ChatList items={items} />
          </div>
        ) : (
          <div className="muted center">{t("Transcript'ini görmek için bir subagent seçin.")}</div>
        )}
      </Panel>
    </Group>
  );
}
