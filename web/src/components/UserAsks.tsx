import { useState } from 'react';
import type { Attention } from '../../../server/types.ts';
import { useStore } from '../store.ts';
import { AttentionDialog } from './AttentionDialog.tsx';
import { SectionHead } from './SideSection.tsx';
import { fmtTime, t } from '../i18n.tsx';

interface Ask {
  a: Attention;
  projectName: string;
}

const ROLE: Record<string, string> = { manager: t('Yönetici'), developer: t('Yazılımcı') };

/** Plain one-line title of a question: first non-empty line, markdown marks dropped. */
const titleOf = (need: string) =>
  (need.split('\n').find((l) => l.trim()) ?? '')
    .replace(/^[#>\-*\s]+/, '')
    .replace(/[*_`]/g, '')
    .trim();

/**
 * "Onayını bekleyenler": every open question for the user, across projects, as compact cards.
 * A card only names the question; the answer (options or a free reply) opens in a dialog.
 */
export function UserAsks({ collapsed = false, onToggle = () => {} }: { collapsed?: boolean; onToggle?: () => void }) {
  const projects = useStore((s) => s.projects);
  const byId = useStore((s) => s.byId);
  const asks: Ask[] = projects.flatMap((p) => (byId[p.id]?.attention ?? []).map((a) => ({ a, projectName: p.name })));
  asks.sort((x, y) => x.a.createdAt - y.a.createdAt);
  const [openId, setOpenId] = useState<number | null>(null);
  const live = openId !== null ? asks.find((x) => x.a.id === openId) : undefined;

  return (
    <div className="user-asks">
      <SectionHead title={t('ONAYINI BEKLEYENLER')} collapsed={collapsed} onToggle={onToggle}>
        {asks.length > 0 && <span className="ua-count">{asks.length}</span>}
      </SectionHead>
      <div className="ua-body">
        {!asks.length && <div className="muted small ua-empty">{t('Bekleyen soru yok.')}</div>}
        {asks.map((x) => (
          <button key={x.a.id} className="ua-card" title={titleOf(x.a.need)} onClick={() => setOpenId(x.a.id)}>
            <span className="ua-text">{titleOf(x.a.need) || t('Soru')}</span>
            <span className="ua-meta">
              <span className="ua-proj">{x.projectName}</span>
              <span>{ROLE[x.a.role] ?? x.a.role}</span>
              {x.a.options.length > 0 && <span>{t('{n} seçenek', { n: x.a.options.length })}</span>}
              <span className="spacer" />
              <span>{fmtTime(x.a.createdAt, { hour: '2-digit', minute: '2-digit' })}</span>
            </span>
          </button>
        ))}
      </div>
      {live && <AttentionDialog projectId={live.a.projectId} projectName={live.projectName} attention={live.a} onLater={() => setOpenId(null)} />}
    </div>
  );
}
