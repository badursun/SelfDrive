import { useCallback, useEffect, useState } from 'react';
import { Ban, Bell, CircleHelp, KeyRound, Loader2, Monitor, PauseCircle, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { api, apiAt, machine, switchMachine } from '../api.ts';
import { Modal } from './bits.tsx';
import { fmtDateTime, t } from '../i18n.tsx';

export interface InboxItem {
  kind: 'ask' | 'hold' | 'blocked' | 'login' | 'security';
  projectId?: string;
  projectName?: string;
  id?: number;
  title: string;
  detail?: string;
  options?: string[];
  approval?: boolean;
  role?: string;
  at: number;
}
interface MachineBox {
  id: string | null; // null = this machine
  name: string;
  online: boolean;
  items: InboxItem[];
  error?: string;
}

const ROLE_TR: Record<string, string> = { manager: t('Yönetici'), developer: t('Yazılımcı'), auditor: t('Denetçi') };
const KIND = {
  ask: { icon: CircleHelp, cls: 'ask' },
  hold: { icon: PauseCircle, cls: 'hold' },
  blocked: { icon: Ban, cls: 'blocked' },
  login: { icon: KeyRound, cls: 'login' },
  security: { icon: ShieldAlert, cls: 'blocked' },
} as const;
const OPEN_TOOLS = 'selfdrive.openTools';

/** Every machine's inbox: this one plus the reachable paired ones. */
async function loadAll(): Promise<MachineBox[]> {
  const mesh = await api<{ node: { name: string }; peers: { id: string; name: string; online: boolean; canReach: boolean }[] }>('GET', '/mesh').catch(() => null);
  const boxes: MachineBox[] = [{ id: null, name: mesh?.node.name ?? t('Bu makine'), online: true, items: [] }];
  for (const p of mesh?.peers ?? []) if (p.canReach) boxes.push({ id: p.id, name: p.name, online: p.online, items: [] });
  await Promise.all(
    boxes.map(async (b) => {
      if (!b.online) return;
      try {
        b.items = (await apiAt<{ items: InboxItem[] }>(b.id, 'GET', '/inbox')).items;
      } catch (e: any) {
        b.error = /404|not found/i.test(e.message) ? t('bu makinedeki SelfDrive eski sürüm; güncelleyince görünür') : e.message;
      }
    }),
  );
  return boxes;
}

/** Bell at the bottom of the activity bar: the total across machines; opens the inbox. */
export function InboxBell({ onOpenProject }: { onOpenProject: (projectId: string) => void }) {
  const [boxes, setBoxes] = useState<MachineBox[] | null>(null);
  const [open, setOpen] = useState(false);
  const refresh = useCallback(() => loadAll().then(setBoxes).catch(() => {}), []);
  useEffect(() => {
    void refresh();
    const id = setInterval(refresh, 60_000);
    return () => clearInterval(id);
  }, [refresh]);
  const total = boxes?.reduce((n, b) => n + b.items.length, 0) ?? 0;
  return (
    <>
      <button className={`inbox-bell ${total ? 'has' : ''}`} title={total ? t('Bana düşenler: {n}', { n: total }) : t('Bana düşenler: yok')} onClick={() => (setOpen(true), void refresh())}>
        <Bell />
        {total > 0 && <span className="inbox-count">{total > 99 ? '99+' : total}</span>}
      </button>
      {open && <InboxModal boxes={boxes} refresh={refresh} onOpenProject={onOpenProject} onClose={() => setOpen(false)} />}
    </>
  );
}

function InboxModal({
  boxes,
  refresh,
  onOpenProject,
  onClose,
}: {
  boxes: MachineBox[] | null;
  refresh: () => Promise<void>;
  onOpenProject: (projectId: string) => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setErr(null);
    try {
      await fn();
      await refresh();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(null);
    }
  };
  /** Show a project: here if that machine is on screen, otherwise switch the screen to it. */
  const go = (on: string | null, projectId?: string, tools = false) => {
    if (on === machine) {
      if (projectId) onOpenProject(projectId);
      if (tools) sessionStorage.setItem(OPEN_TOOLS, '1'), window.dispatchEvent(new Event('selfdrive:open-tools'));
      onClose();
      return;
    }
    if (projectId) localStorage.setItem('selfdrive.active', projectId);
    if (tools) sessionStorage.setItem(OPEN_TOOLS, '1');
    switchMachine(on);
  };
  const total = boxes?.reduce((n, b) => n + b.items.length, 0) ?? 0;

  return (
    <Modal title={t('Bana düşenler')} subtitle={t('Tüm makinelerde kararını ya da bakmanı bekleyenler')} icon={<Bell />} size="lg" onClose={onClose}>
      <div className="inbox">
        <div className="inbox-top small muted">
          {total ? t('{n} şey senin kararını ya da bakmanı bekliyor.', { n: total }) : t('Şu an hiçbir makinede seni bekleyen bir şey yok.')}
          <span className="spacer" />
          <button className="ghost icon" title={t('Yenile')} onClick={() => void run('refresh', async () => {})}>
            <RefreshCw className={busy === 'refresh' ? 'spin' : ''} />
          </button>
        </div>
        {err && <div className="mesh-err">{err}</div>}
        {!boxes && (
          <div className="muted small">
            <Loader2 className="spin" /> {t('Makineler soruluyor…')}
          </div>
        )}
        {boxes?.map((b) => (
          <section key={b.id ?? 'local'} className={`inbox-machine ${b.items.length ? '' : 'clear'}`}>
            <h4>
              <Monitor />
              {b.name}
              {b.id === null && <span className="muted small">{t('bu makine')}</span>}
              {machine === b.id && b.id !== null && <span className="muted small">{t('ekranda')}</span>}
              <span className="spacer" />
              {!b.online ? (
                <span className="small warn-text">{t('ulaşılamıyor')}</span>
              ) : b.error ? (
                <span className="small warn-text">{b.error}</span>
              ) : b.items.length ? (
                <span className="inbox-n">{b.items.length}</span>
              ) : (
                <span className="small ok-text">
                  <ShieldCheck /> {t('temiz')}
                </span>
              )}
            </h4>
            {b.items.map((it, i) => {
              const K = KIND[it.kind];
              const key = `${b.id}-${it.kind}-${it.projectId}-${it.id ?? i}`;
              return (
                <div key={key} className={`inbox-item k-${K.cls}`}>
                  <K.icon className="inbox-ic" />
                  <div className="inbox-main">
                    <div className="inbox-meta small">
                      {it.projectName && <b>{it.projectName}</b>}
                      {it.role && <span className={`role-chip r-${it.role}`}>{ROLE_TR[it.role] ?? it.role}</span>}
                      {it.at > 0 && <span className="muted">{fmtDateTime(it.at, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>}
                    </div>
                    <div className="inbox-title">{it.title}</div>
                    {it.detail && <div className="inbox-detail small muted">{it.detail}</div>}
                    {it.kind === 'ask' && !!it.options?.length && (
                      <div className="inbox-opts">
                        {it.options.map((o) => (
                          <button
                            key={o}
                            disabled={busy === key}
                            onClick={() => void run(key, () => apiAt(b.id, 'POST', `/projects/${it.projectId}/attention/${it.id}`, { answer: o }))}
                          >
                            {o}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="inbox-acts">
                    {it.kind === 'hold' && (
                      <button disabled={busy === key} onClick={() => void run(key, () => apiAt(b.id, 'POST', `/projects/${it.projectId}/unhold`))}>
                        {t('Devam et')}
                      </button>
                    )}
                    {it.kind === 'security' ? (
                      <button disabled={busy === key} onClick={() => void run(key, () => apiAt(b.id, 'POST', '/auth/spray/dismiss'))}>
                        {t('Anladım')}
                      </button>
                    ) : it.kind === 'login' ? (
                      <button className="primary" onClick={() => go(b.id, undefined, true)}>
                        {t('Giriş yap')}
                      </button>
                    ) : (
                      <button className={it.approval || (it.kind === 'ask' && !it.options?.length) ? 'primary' : ''} onClick={() => go(b.id, it.projectId)}>
                        {t('Aç')}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </Modal>
  );
}

/** After switching machines for "Giriş yap": open that machine's tools dialog once. */
export const consumeOpenTools = () => {
  const v = sessionStorage.getItem(OPEN_TOOLS);
  sessionStorage.removeItem(OPEN_TOOLS);
  return !!v;
};
