import { useCallback, useEffect, useState } from 'react';
import { GitBranch, GitMerge, Link2, Loader2, Monitor, Trash2 } from 'lucide-react';
import type { Project } from '../../../server/types.ts';
import { api, apiAt, machine, onMessage } from '../api.ts';
import { Modal } from './bits.tsx';
import { useConfirm } from './ui.tsx';
import { t, tx } from '../i18n.tsx';

interface Identity {
  remote: string | null;
  root: string | null;
  branch: string | null;
}
interface Link {
  id: string;
  peerId: string;
  peerName: string;
  peerProjectId: string;
  peerProjectName: string;
  main: 'here' | 'peer';
  remote: string | null;
  createdAt: number;
}
interface SharedState {
  identity: Identity;
  links: Link[];
  main: boolean;
  prefix: string;
}
interface Candidate {
  peerId: string;
  peerName: string;
  projectId: string;
  name: string;
  path: string;
}

const same = (a: Identity, b: Identity) => !!((a.root && a.root === b.root) || (a.remote && a.remote === b.remote));

export function useShared(projectId: string) {
  const [s, setS] = useState<SharedState | null>(null);
  const load = useCallback(() => api<SharedState>('GET', `/projects/${projectId}/shared`).then(setS).catch(() => setS(null)), [projectId]);
  useEffect(() => {
    void load();
    return onMessage((m) => m.type === 'shared' && m.projectId === projectId && void load());
  }, [load, projectId]);
  return [s, load] as const;
}

/** Toolbar badge for a shared project: who else has it and who merges. */
export function SharedBadge({ project, onOpen }: { project: Project; onOpen: () => void }) {
  const [s] = useShared(project.id);
  if (!s?.links.length) return null;
  const peers = s.links.map((l) => l.peerName).join(', ');
  return (
    <button
      className={`shared-badge ${s.main ? 'main' : ''}`}
      onClick={onOpen}
      title={`${t('Ortak proje: {peers}.', { peers })} ${s.main ? t("Ana makine bu: main'e yalnızca burada birleştirilir.") : t('Ana makine {name}; burada {prefix}… dallarında çalışılır.', { name: s.links.find((l) => l.main === 'peer')?.peerName ?? '', prefix: s.prefix })}`}
    >
      {s.main ? <GitMerge /> : <GitBranch />}
      <span>{s.links.length}</span>
    </button>
  );
}

export function SharedProjectModal({ project, onClose }: { project: Project; onClose: () => void }) {
  const [s, load] = useShared(project.id);
  const [cands, setCands] = useState<Candidate[] | null>(null);
  const [mainSel, setMainSel] = useState<Record<string, 'here' | 'peer'>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const confirm = useConfirm();

  // look for the same repository on the paired machines (this screen's machine must be this one)
  useEffect(() => {
    if (!s || machine) return;
    let stop = false;
    (async () => {
      const mesh = await api<{ peers: { id: string; name: string; online: boolean; canReach: boolean }[] }>('GET', '/mesh').catch(() => null);
      const out: Candidate[] = [];
      await Promise.all(
        (mesh?.peers ?? [])
          .filter((p) => p.online && p.canReach)
          .map(async (p) => {
            const ids = await apiAt<(Identity & { projectId: string; name: string; path: string })[]>(p.id, 'GET', '/git-identities').catch(() => []);
            for (const x of ids) if (same(s.identity, x)) out.push({ peerId: p.id, peerName: p.name, projectId: x.projectId, name: x.name, path: x.path });
          }),
      );
      if (!stop) setCands(out);
    })();
    return () => void (stop = true);
  }, [s?.identity.root, s?.identity.remote]);

  const run = async (k: string, fn: () => Promise<unknown>) => {
    setBusy(k);
    setErr(null);
    try {
      await fn();
      await load();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(null);
    }
  };
  const linked = (c: Candidate) => s?.links.some((l) => l.peerId === c.peerId && l.peerProjectId === c.projectId);

  return (
    <Modal title={t('Ortak proje')} subtitle={project.name} icon={<GitMerge />} size="lg" onClose={onClose}>
      <div className="shared">
        <p className="small muted shared-intro">
          {tx(
            "Aynı git deposu başka bir makinede de proje olarak açıksa ikisini bağlayabilirsin. Kod ortak uzak depo (origin) üzerinden akar: ana olmayan makine yalnızca <code>{branches}</code> dallarında çalışır ve main'e push edemez; ana makinenin yöneticisi bu dalları denetçi onayından sonra main'e birleştirir. SelfDrive dalları birkaç dakikada bir izler ve değişiklikleri yöneticiye bildirir.",
            { branches: `sd/<${t('makine')}>/…` },
          )}
        </p>
        {err && <div className="mesh-err">{err}</div>}
        {!s ? (
          <div className="muted small">
            <Loader2 className="spin" /> {t('Okunuyor…')}
          </div>
        ) : !s.identity.root ? (
          <div className="warn-text small">{t('Bu klasör bir git deposu değil (ya da hiç commit yok). Ortak proje için git ve bir uzak depo (origin) gerekir.')}</div>
        ) : (
          <>
            <section className="mesh-card">
              <h4>
                <GitBranch /> {t('Bu proje')}
              </h4>
              <div className="small shared-id">
                <span className="muted">{t('uzak depo')}</span> <code>{s.identity.remote ?? t('yok (origin tanımlı değil)')}</code>
                <span className="muted">{t('ilk commit')}</span> <code>{s.identity.root.slice(0, 10)}</code>
                <span className="muted">{t('dal')}</span> <code>{s.identity.branch}</code>
                <span className="muted">{t('bu makinenin dalları')}</span> <code>{s.prefix}…</code>
              </div>
              {!s.identity.remote && <div className="small warn-text">{t('Uzak depo yok: makineler kodu paylaşamaz. Önce bir origin ekle.')}</div>}
            </section>

            <section className="mesh-card">
              <h4>
                <Link2 /> {t('Bağlantılar')} <span className="muted">{s.links.length}</span>
              </h4>
              {!s.links.length && <div className="small muted">{t('Bu proje henüz başka bir makineyle bağlı değil.')}</div>}
              {s.links.map((l) => (
                <div key={l.id} className="mesh-peer">
                  <Monitor />
                  <div className="mp-main">
                    <b>{l.peerName}</b> · {l.peerProjectName}
                    <div className="small muted">
                      {l.main === 'here'
                        ? t('Ana makine: bu makine (birleştirme burada)')
                        : t('Ana makine: {name} (burada yalnızca {prefix}… dalları)', { name: l.peerName, prefix: s.prefix })}
                    </div>
                  </div>
                  <button
                    className="ghost icon danger"
                    title={t('Bağlantıyı kaldır')}
                    onClick={async () =>
                      (await confirm({
                        title: t('Bağlantı kaldırılsın mı?'),
                        description: t('{name} ile bu proje artık ortak sayılmaz; dal kuralı ve izleme durur. Kod ve dallar olduğu gibi kalır; karşı tarafa da bildirilir.', { name: l.peerName }),
                        confirmLabel: t('Kaldır'),
                        destructive: true,
                      })) && void run(l.id, () => api('DELETE', `/projects/${project.id}/links/${l.id}`))
                    }
                  >
                    <Trash2 />
                  </button>
                </div>
              ))}
            </section>

            <section className="mesh-card">
              <h4>
                <GitMerge /> {t('Diğer makinelerde aynı depo')}
              </h4>
              {machine ? (
                <div className="small muted">{t('Bağlantıyı bu projenin kendi makinesinden kur (makine seçiciden o makineye dön).')}</div>
              ) : !cands ? (
                <div className="small muted">
                  <Loader2 className="spin" /> {t('Eşli makinelere soruluyor…')}
                </div>
              ) : !cands.filter((c) => !linked(c)).length ? (
                <div className="small muted">
                  {t('Eşli makinelerde bu depoyu kullanan bağlanmamış bir proje yok. Diğer makinede aynı depoyu proje olarak ekle (Yeni proje → klasör), sonra buraya dön.')}
                </div>
              ) : (
                cands
                  .filter((c) => !linked(c))
                  .map((c) => {
                    const k = `${c.peerId}:${c.projectId}`;
                    const main = mainSel[k] ?? 'here';
                    return (
                      <div key={k} className="shared-cand">
                        <div>
                          <b>{c.peerName}</b> · {c.name}
                          <div className="small muted mono-line">{c.path}</div>
                        </div>
                        <div className="shared-main small">
                          <span className="muted">{t('Ana makine:')}</span>
                          <label>
                            <input type="radio" checked={main === 'here'} onChange={() => setMainSel({ ...mainSel, [k]: 'here' })} /> {t('bu makine')}
                          </label>
                          <label>
                            <input type="radio" checked={main === 'peer'} onChange={() => setMainSel({ ...mainSel, [k]: 'peer' })} /> {c.peerName}
                          </label>
                        </div>
                        <button className="primary" disabled={busy === k} onClick={() => void run(k, () => api('POST', `/projects/${project.id}/links`, { peerId: c.peerId, peerProjectId: c.projectId, main }))}>
                          {busy === k ? t('Bağlanıyor…') : t('Bağla')}
                        </button>
                      </div>
                    );
                  })
              )}
            </section>
          </>
        )}
      </div>
    </Modal>
  );
}
