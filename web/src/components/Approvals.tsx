import type { AgentStatus } from '../../../server/types.ts';
import { api } from '../api.ts';
import { CircleHelp, Monitor, ShieldQuestion, type LucideIcon } from 'lucide-react';
import { t } from '../i18n.tsx';

const SOURCE: Record<string, { label: string; icon: LucideIcon }> = {
  permission: { label: t('İzin isteği'), icon: ShieldQuestion },
  dialog: { label: t('Terminal soruyor'), icon: Monitor },
  question: { label: t('Soru'), icon: CircleHelp },
};

export function Approvals({ projectId, status }: { projectId: string; status: AgentStatus }) {
  if (!status.approvals.length) return null;
  return (
    <div className="approvals">
      {status.approvals.map((a) => (
        <div key={a.id} className={`approval src-${a.source}`}>
          <div className="row">
            {(() => {
              const src = SOURCE[a.source];
              return (
                <span className="muted small with-icon">
                  {src && <src.icon />} {src?.label ?? a.source}
                </span>
              );
            })()}
            <b>{a.title}</b>
          </div>
          {a.detail && <pre>{a.detail}</pre>}
          <div className="row">
            {a.options.map((o) => (
              <button
                key={o.id}
                className={o.kind === 'allow' ? 'primary' : o.kind === 'deny' ? 'danger' : ''}
                onClick={() => api('POST', `/projects/${projectId}/agents/${status.role}/approval`, { id: a.id, option: o.id })}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
