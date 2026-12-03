import { useEffect, useState } from 'react';
import { BellRing, Send } from 'lucide-react';
import type { Attention } from '../../../server/types.ts';
import { api } from '../api.ts';
import { Markdown, timeOf } from './bits.tsx';

const ROLE: Record<string, string> = { manager: 'Yönetici', developer: 'Yazılımcı' };

/** An agent cannot go on without you: reason, what it needs, quick options or a free answer. */
export function AttentionDialog({ projectId, projectName, attention, onLater }: { projectId: string; projectName: string; attention: Attention; onLater: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setText('');
    setError(null);
  }, [attention.id]);

  const answer = async (value: string | null) => {
    setBusy(true);
    try {
      await api('POST', `/projects/${projectId}/attention/${attention.id}`, { answer: value });
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-bg attention-bg" role="alertdialog" aria-modal="true" aria-labelledby={`att-${attention.id}`}>
      <div className="modal wide attention">
        <div className="attention-head">
          <BellRing />
          <div>
            <h3 id={`att-${attention.id}`}>{ROLE[attention.role]} senden bir şey istiyor</h3>
            <div className="muted small">
              {projectName} · {timeOf(attention.createdAt)}
              {attention.auto && ' · ajan sebep bildirmeden durduğu için SelfDrive açtı'}
            </div>
          </div>
        </div>
        <div className="attention-section">
          <div className="attention-label">Sebep</div>
          <Markdown text={attention.reason} />
        </div>
        <div className="attention-section need">
          <div className="attention-label">İstediği</div>
          <Markdown text={attention.need} />
        </div>
        {attention.options.length > 0 && (
          <div className="attention-options">
            {attention.options.map((o) => (
              <button key={o} disabled={busy} onClick={() => answer(o)}>
                {o}
              </button>
            ))}
          </div>
        )}
        <div className="prompt">
          <textarea
            rows={3}
            value={text}
            placeholder="Kendi cevabını yaz… (ajana mesaj olarak gider)"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && text.trim()) {
                e.preventDefault();
                void answer(text.trim());
              }
            }}
          />
          <div className="prompt-toolbar">
            <span className="prompt-hint">Enter gönderir · Shift+Enter yeni satır</span>
            <button className="prompt-send" disabled={busy || !text.trim()} onClick={() => answer(text.trim())} title="Cevabı gönder">
              <Send />
            </button>
          </div>
        </div>
        {error && <div className="error">{error}</div>}
        <div className="row end">
          <button className="ghost" onClick={() => answer(null)} disabled={busy} title="Uyarıyı kapat, ajana bir şey gönderme">
            Yok say
          </button>
          <button onClick={onLater} title="Şimdilik gizle; araç çubuğundaki zil ile tekrar açılır">
            Sonra
          </button>
        </div>
      </div>
    </div>
  );
}
