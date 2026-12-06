import { useEffect, useState } from 'react';
import { Send } from 'lucide-react';
import type { Attention } from '../../../server/types.ts';
import { api } from '../api.ts';
import { useStore } from '../store.ts';
import { AttentionDialog } from './AttentionDialog.tsx';
import { Markdown } from './bits.tsx';
import { SectionHead } from './SideSection.tsx';
import { t } from '../i18n.tsx';

interface Ask {
  a: Attention;
  projectName: string;
}

/**
 * "Onayını bekleyenler": every open question for the user, across projects, as a one-line todo list.
 * Only the manager (and SelfDrive itself) writes to it; a click opens the answer in place.
 */
export function UserAsks({ collapsed = false, onToggle = () => {}, onResize = () => {} }: { collapsed?: boolean; onToggle?: () => void; onResize?: () => void }) {
  const projects = useStore((s) => s.projects);
  const byId = useStore((s) => s.byId);
  const asks: Ask[] = projects.flatMap((p) => (byId[p.id]?.attention ?? []).map((a) => ({ a, projectName: p.name })));
  asks.sort((x, y) => x.a.createdAt - y.a.createdAt);
  const many = new Set(asks.map((x) => x.a.projectId)).size > 1;
  const [openId, setOpenId] = useState<number | null>(null);
  const [dialog, setDialog] = useState<Ask | null>(null);
  const live = dialog && asks.find((x) => x.a.id === dialog.a.id);
  // An opened answer needs room: let the sidebar re-fit its sections.
  useEffect(() => {
    onResize();
  }, [openId]);

  return (
    <div className="user-asks">
      <SectionHead title={t('ONAYINI BEKLEYENLER')} collapsed={collapsed} onToggle={onToggle}>
        {asks.length > 0 && <span className="ua-count">{asks.length}</span>}
      </SectionHead>
      <div className="ua-body">
        {!asks.length && <div className="muted small ua-empty">{t('Bekleyen soru yok.')}</div>}
        {asks.map((x) => {
          const open = openId === x.a.id;
          return (
            <div key={x.a.id} className={`ua-item ${open ? 'open' : ''}`}>
              <button
                className="ua-row"
                aria-expanded={open}
                title={x.a.need}
                onClick={() => (x.a.action ? setDialog(x) : setOpenId(open ? null : x.a.id))}
              >
                <input type="checkbox" checked={false} readOnly tabIndex={-1} aria-hidden="true" />
                <span className="ua-text">{x.a.need.split('\n')[0]}</span>
                {many && <span className="ua-proj">{x.projectName}</span>}
              </button>
              {open && <AskAnswer ask={x} onDone={() => setOpenId(null)} />}
            </div>
          );
        })}
      </div>
      {live && <AttentionDialog projectId={live.a.projectId} projectName={live.projectName} attention={live.a} onLater={() => setDialog(null)} />}
    </div>
  );
}

function AskAnswer({ ask, onDone }: { ask: Ask; onDone: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (answer: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await api('POST', `/projects/${ask.a.projectId}/attention/${ask.a.id}`, { answer });
      onDone();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ua-answer">
      {ask.a.need.includes('\n') && <Markdown text={ask.a.need} />}
      {ask.a.reason && (
        <div className="ua-reason">
          <Markdown text={ask.a.reason} />
        </div>
      )}
      {ask.a.options.length > 0 && (
        <div className="ua-options">
          {ask.a.options.map((o) => (
            <button key={o} className={text === o ? 'picked' : ''} disabled={busy} onClick={() => setText(o)}>
              {o}
            </button>
          ))}
        </div>
      )}
      <textarea
        rows={2}
        autoFocus
        value={text}
        disabled={busy}
        placeholder={t('Cevabını yaz… (Enter gönderir)')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && text.trim()) {
            e.preventDefault();
            void send(text.trim());
          }
          if (e.key === 'Escape') onDone();
        }}
      />
      {error && <div className="error small">{error}</div>}
      <div className="ua-actions">
        <span className="muted small">{ask.projectName}</span>
        <span className="spacer" />
        <button className="ghost small" disabled={busy} onClick={() => send(null)} title={t('Soruyu listeden kaldır, cevap gönderme')}>
          {t('Yok say')}
        </button>
        <button className="primary small" disabled={busy || !text.trim()} onClick={() => send(text.trim())} title={t('Cevabı gönder')}>
          <Send /> {t('Gönder')}
        </button>
      </div>
    </div>
  );
}
