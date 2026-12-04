import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { AgentState } from '../../../server/types.ts';
import { X } from 'lucide-react';
import { fmtTime, t } from '../i18n.tsx';

export const STATE_LABEL: Record<AgentState, string> = {
  stopped: t('kapalı'),
  starting: t('açılıyor'),
  idle: t('boşta'),
  working: t('çalışıyor'),
  waiting: t('onay bekliyor'),
  error: t('hata'),
};

export function StateDot({ state, title }: { state: AgentState; title?: string }) {
  return <span className={`dot s-${state}`} title={`${title ? title + ': ' : ''}${STATE_LABEL[state]}`} />;
}

/** Rendered into document.body: a modal opened from inside a panel must never be clipped by that panel. */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return createPortal(
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="ghost icon" onClick={onClose} title={t('Kapat')}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export const timeOf = (ts: number) => fmtTime(ts, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** Tiny markdown: fenced code, inline code, bold, links as text. Enough for agent replies. */
function inline(text: string, key: string | number) {
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).map((s, j) =>
    s.startsWith('`') && s.endsWith('`') && s.length > 1 ? (
      <code key={`${key}-${j}`}>{s.slice(1, -1)}</code>
    ) : s.startsWith('**') && s.endsWith('**') && s.length > 4 ? (
      <b key={`${key}-${j}`}>{s.slice(2, -2)}</b>
    ) : (
      s
    ),
  );
}

/** Small Markdown: code fences, headings, bullet / numbered / checkbox lists, `code` and **bold**. */
function blocks(text: string, base: number) {
  const out: ReactNode[] = [];
  let para: string[] = [];
  let list: { ordered: boolean; items: { check: boolean | null; text: string }[] } | null = null;
  const flushPara = () => {
    if (para.length) out.push(<p key={`${base}-p${out.length}`}>{inline(para.join('\n'), out.length)}</p>);
    para = [];
  };
  const flushList = () => {
    if (!list) return;
    const Tag = list.ordered ? 'ol' : 'ul';
    out.push(
      <Tag key={`${base}-l${out.length}`} className={list.items.some((i) => i.check !== null) ? 'md-checks' : ''}>
        {list.items.map((it, i) => (
          <li key={i} className={it.check === null ? '' : it.check ? 'done' : 'open'}>
            {it.check !== null && <span className="md-box">{it.check ? '☑' : '☐'}</span>}
            {inline(it.text, i)}
          </li>
        ))}
      </Tag>,
    );
    list = null;
  };
  for (const line of text.split('\n')) {
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    const li = line.match(/^\s*(?:([-*+])|(\d+)[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/);
    if (h) {
      flushPara();
      flushList();
      out.push(
        <div key={`${base}-h${out.length}`} className={`md-h md-h${h[1].length}`}>
          {inline(h[2], out.length)}
        </div>,
      );
    } else if (li) {
      flushPara();
      const ordered = !!li[2];
      if (list && list.ordered !== ordered) flushList();
      list ??= { ordered, items: [] };
      list.items.push({ check: li[3] === undefined ? null : li[3] !== ' ', text: li[4] });
    } else if (!line.trim()) {
      flushPara();
      flushList();
    } else {
      flushList();
      para.push(line);
    }
  }
  flushPara();
  flushList();
  return out;
}

export function Markdown({ text }: { text: string }) {
  const parts = text.split(/```[^\n]*\n?/);
  return (
    <div className="md">
      {parts.map((p, i) => (i % 2 ? <pre key={i}>{p.replace(/\n$/, '')}</pre> : blocks(p, i)))}
    </div>
  );
}
