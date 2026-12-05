import type { ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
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

// Codex desktop-app directives (::browser-complete{…}, ::git-commit{…}) mean nothing here
const DIRECTIVE = /^::[\w-]+\{[^\n]*\}[ \t]*$/gm;
const MD_COMPONENTS: Components = {
  // links open beside SelfDrive; app-internal schemes (plugin://, codex://) are shown as plain text
  a: ({ href, children }) =>
    href && /^(https?:|mailto:)/i.test(href) ? (
      <a href={href} target="_blank" rel="noreferrer noopener">
        {children}
      </a>
    ) : (
      <span className="md-link-text">{children}</span>
    ),
  table: ({ children }) => (
    <div className="md-table">
      <table>{children}</table>
    </div>
  ),
  input: ({ checked }) => <span className="md-box">{checked ? '☑' : '☐'}</span>,
};

/** Agent replies and notes: GitHub-flavoured Markdown (tables, links, lists, code); raw HTML is not rendered. */
export function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={MD_COMPONENTS} skipHtml>
        {text.replace(DIRECTIVE, '').trim()}
      </ReactMarkdown>
    </div>
  );
}
