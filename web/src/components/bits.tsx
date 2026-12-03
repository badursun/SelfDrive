import type { ReactNode } from 'react';
import type { AgentState } from '../../../server/types.ts';
import { X } from 'lucide-react';

export const STATE_LABEL: Record<AgentState, string> = {
  stopped: 'kapalı',
  starting: 'açılıyor',
  idle: 'boşta',
  working: 'çalışıyor',
  waiting: 'onay bekliyor',
  error: 'hata',
};

export function StateDot({ state, title }: { state: AgentState; title?: string }) {
  return <span className={`dot s-${state}`} title={`${title ? title + ': ' : ''}${STATE_LABEL[state]}`} />;
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="ghost icon" onClick={onClose} title="Kapat">
            <X />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export const timeOf = (ts: number) => new Date(ts).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** Tiny markdown: fenced code, inline code, bold, links as text. Enough for agent replies. */
export function Markdown({ text }: { text: string }) {
  const parts = text.split(/```[^\n]*\n?/);
  return (
    <div className="md">
      {parts.map((p, i) =>
        i % 2 ? (
          <pre key={i}>{p.replace(/\n$/, '')}</pre>
        ) : (
          <span key={i}>
            {p.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).map((s, j) =>
              s.startsWith('`') && s.endsWith('`') && s.length > 1 ? (
                <code key={j}>{s.slice(1, -1)}</code>
              ) : s.startsWith('**') && s.endsWith('**') && s.length > 4 ? (
                <b key={j}>{s.slice(2, -2)}</b>
              ) : (
                s
              ),
            )}
          </span>
        ),
      )}
    </div>
  );
}
