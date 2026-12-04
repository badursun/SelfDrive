import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { t } from '../i18n.tsx';

/** Header of a collapsible sidebar section (Projeler / Kullanım / Sistem): a distinct strip; a click folds the section. */
export function SectionHead({ title, collapsed, onToggle, children }: { title: string; collapsed: boolean; onToggle: () => void; children?: ReactNode }) {
  return (
    <div className={`sec-head ${collapsed ? 'collapsed' : ''}`} onClick={onToggle} role="button" aria-expanded={!collapsed} title={collapsed ? t('Aç') : t('Daralt')}>
      <ChevronRight className="sec-chev" />
      <span className="sec-title">{title}</span>
      <span className="spacer" />
      {/* actions in the header (e.g. "+") must not fold the section */}
      <span className="sec-actions" onClick={(e) => e.stopPropagation()}>
        {children}
      </span>
    </div>
  );
}
