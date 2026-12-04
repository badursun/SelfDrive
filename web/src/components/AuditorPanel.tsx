import { ScanSearch } from 'lucide-react';
import type { AgentStatus, ChatItem, Project } from '../../../server/types.ts';
import { api } from '../api.ts';
import { STATE_LABEL, StateDot } from './bits.tsx';
import { AgentBar } from './AgentBar.tsx';
import { Approvals } from './Approvals.tsx';
import { ChatPanel } from './ManagerChat.tsx';
import { useAlert } from './ui.tsx';
import { t, tx } from '../i18n.tsx';

/** The independent auditor: off by default; one switch turns it on. */
export function AuditorPanel({ project, status, items, flash }: { project: Project; status: AgentStatus; items: ChatItem[]; flash?: 'start' | 'end' }) {
  const alert = useAlert();
  if (!project.settings.auditor)
    return (
      <div className="side-panel">
        <div className="sp-head">
          <ScanSearch />
          <b>{t('Denetçi')}</b>
        </div>
        <div className="sp-intro">
          <p>
            {tx(
              'Denetçi, yazılımcının "bitti" dediği her işi <b>bağımsız olarak</b> kontrol eden üçüncü bir ajandır. Raporu körü körüne kabul etmez: diff\'i okur, testleri kendisi çalıştırır, her kabul kriterini tek tek işaretler. O onaylamadan görev kapanmaz; reddederse bulgularıyla yöneticiye döner.',
            )}
          </p>
          <p className="muted small">{t('Kod değiştirmez, yalnızca okur ve kontrol eder. Farklı bir model seçmek kör noktaları azaltır.')}</p>
          <button
            className="primary"
            onClick={() =>
              api('PATCH', `/projects/${project.id}`, { settings: { ...project.settings, auditor: true } }).catch((e) => alert(t('Açılamadı'), e.message))
            }
          >
            {t('Denetçiyi ekle')}
          </button>
        </div>
      </div>
    );
  return (
    <div className="side-panel">
      <section className={`pane role-auditor is-${status.state} ${flash ? `flash-${flash}` : ''}`}>
        <AgentBar project={project} role="auditor" status={status} />
        {/* The panel is narrow, so the bar's activity text gets squeezed out: say it here in full, always. */}
        <div className={`auditor-state s-${status.state} desktop-only`}>
          <StateDot state={status.state} />
          <b>{STATE_LABEL[status.state]}</b>
          <span>{status.activity || (status.state === 'stopped' ? t('Başlat ile açılır; doğrulama gelince çalışır.') : '')}</span>
        </div>
        <Approvals projectId={project.id} status={status} />
        <ChatPanel project={project} role="auditor" items={items} status={status} />
      </section>
    </div>
  );
}
