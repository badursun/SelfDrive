import { useEffect, useState } from 'react';
import { type AgentConfig, type AgentStatus, type Project, type Role } from '../../../server/types.ts';
import { api } from '../api.ts';
import { useStore } from '../store.ts';
import { Modal, STATE_LABEL, StateDot } from './bits.tsx';
import { Tip, useAlert, useConfirm } from './ui.tsx';
import { History, Mail, MoreHorizontal, RefreshCw, Minimize2, Play, Power, RotateCw, Settings2, Square, SquarePen } from 'lucide-react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useNarrow } from '../narrow.ts';
import { AgentSettings } from './AgentChain.tsx';
import { fmtDateTime, fmtNum, fmtTime, t } from '../i18n.tsx';

/** Shown until the adapter list (which asks each CLI for its models) has loaded. */
const FALLBACK_NAME: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'opencode' };
const ROLE_LABEL: Record<Role, string> = { manager: t('Yönetici'), developer: t('Yazılımcı'), auditor: t('Denetçi') };

/** A backup runs (link n/total) or a retry is pending after a temporary API error. */
function LinkChips({ status }: { status: AgentStatus }) {
  const l = status.link;
  const r = status.retry;
  return (
    <>
      {l && l.index > 0 && (
        <span className="ab-link" title={
            l.reason
              ? t('Yedek ajan çalışıyor ({index}/{total}) — {reason}. Görev bitince ana ajana dönülür.', { index: l.index + 1, total: l.total, reason: l.reason })
              : t('Yedek ajan çalışıyor ({index}/{total}). Görev bitince ana ajana dönülür.', { index: l.index + 1, total: l.total })
          }
        >
          {t('yedek {index}/{total}', { index: l.index + 1, total: l.total })}
        </span>
      )}
      {r && (
        <span className="ab-retry" title={t("Geçici API hatası; {time}'de yeniden denenecek", { time: fmtTime(r.at, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) })}>
          {t('deneme {attempt}/{max}', { attempt: r.n, max: r.max })}
        </span>
      )}
    </>
  );
}

/** "· 45 sn" since the running step began, ticking every second (the server sends the start, not a fixed text). */
function Clock({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const s = Math.max(0, Math.round((now - since) / 1000));
  return <span className="ab-clock">{' · '}{s < 90 ? t('{n} sn', { n: s }) : t('{n} dk', { n: Math.round(s / 60) })}</span>;
}

export function AgentBar({ project, role, status }: { project: Project; role: Role; status: AgentStatus }) {
  const [editing, setEditing] = useState(false);
  const [picking, setPicking] = useState(false);
  const narrow = useNarrow();
  const [lineOpen, setLineOpen] = useState(false);
  const confirm = useConfirm();
  const alert = useAlert();
  const adapters = useStore((s) => s.adapters);
  const cfg = project.settings.agents[role];
  // a backup may be running: show the CLI that actually runs, not only the configured primary
  const runAdapter = status.link?.index ? status.adapter : cfg.adapter;
  const adapter = adapters.find((a) => a.id === runAdapter);
  const perm = adapter?.permissions.find((p) => p.id === cfg.permission) ??
    (['bypassPermissions', 'bypass'].includes(cfg.permission) ? { id: cfg.permission, label: cfg.permission, dangerous: true } : undefined);
  const act = (action: string) => api('POST', `/projects/${project.id}/agents/${role}/${action}`).catch((e) => alert(t('İşlem yapılamadı'), e.message));
  const running = status.state !== 'stopped' && status.state !== 'error';
  const ctx = status.context;

  const stateTip = `${STATE_LABEL[status.state]}${status.detail ? ` — ${status.detail}` : ''}`;
  const permTip = t('Yetki: {permission}', { permission: perm?.label ?? cfg.permission });

  const pct = ctx?.percent ?? null;
  const modelTip = [
    `${adapter?.name ?? cfg.adapter} · ${cfg.model ?? t('varsayılan model')}${cfg.effort ? ` · ${cfg.effort}` : ''}`,
    permTip,
  ];

  const newSession = async () =>
    (await confirm({
      title: t('{role} için yeni oturum açılsın mı?', { role: ROLE_LABEL[role] }),
      description: t('Ajan önceki konuşmayı hatırlamaz. Eski oturum silinmez; Oturumlar penceresinden geri dönebilirsin.'),
      confirmLabel: t('Yeni oturum'),
    })) && act('new-session');

  // Phone: the tab already names the role; keep the tool, context and one clear action, the rest in a "⋯" menu.
  if (narrow)
    return (
      <>
      <div className={`agent-bar compact s-${status.state}`}>
        <div className="ab-ctx-line" aria-hidden>
          <div style={{ width: `${pct ?? 0}%` }} className={pct != null && pct > 80 ? 'hot' : ''} />
        </div>
        <button className={`ab-tool ${perm?.dangerous ? 'danger' : ''}`} onClick={() => setEditing(true)} title={t('{model} · {permission} — tıkla: değiştir', { model: modelTip[0], permission: modelTip[1] })}>
          {perm?.dangerous && <span className="ab-tool-flag" aria-label={t('bypass: onay istemeden çalışır')} />}
          <span className="ab-tool-name">{adapter?.name ?? FALLBACK_NAME[runAdapter] ?? runAdapter}</span>
        </button>
        {/* the activity line below already says what it is doing; the state only when there is none */}
        {!status.activity && <span className="ab-state">{STATE_LABEL[status.state]}</span>}
        {pct != null && <span className={`ab-pct ${pct > 80 ? 'hot' : ''}`}>{pct}%</span>}
        <LinkChips status={status} />
        {status.queue > 0 && (
          <span className="ab-flag" title={t('{n} mesaj sırada', { n: status.queue })}>
            <Mail /> {status.queue}
          </span>
        )}
        <span className="spacer" />
        {running ? (
          status.state === 'working' && (
            <button className="ab-main" onClick={() => act('interrupt')} title={t('Çalışan turu durdur')}>
              <Square /> {t('Durdur')}
            </button>
          )
        ) : (
          <button className="ab-main start" onClick={() => act('start')} title={t('Kayıtlı oturumuyla açılır')}>
            <Play /> {t('Başlat')}
          </button>
        )}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button className="ab-more" aria-label={t('Ajan işlemleri')} title={t('Ajan işlemleri')}>
              <MoreHorizontal />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className="menu" align="end" sideOffset={6}>
              <DropdownMenu.Label className="menu-label">
                {ROLE_LABEL[role]} · {STATE_LABEL[status.state]}
                {perm?.dangerous ? t(' · bypass (onay istemez)') : ''}
              </DropdownMenu.Label>
              {running ? (
                <>
                  {status.state === 'working' && (
                    <DropdownMenu.Item className="menu-item" onSelect={() => act('interrupt')}>
                      <Square /> {t('Çalışan turu durdur')}
                    </DropdownMenu.Item>
                  )}
                  <DropdownMenu.Item className="menu-item" onSelect={() => act('compact')}>
                    <Minimize2 /> {t("Context'i sıkıştır")}
                  </DropdownMenu.Item>
                  <DropdownMenu.Item className="menu-item" onSelect={() => act('restart')}>
                    <RotateCw /> {t('Aynı oturumla yeniden başlat')}
                  </DropdownMenu.Item>
                  <DropdownMenu.Item className="menu-item danger" onSelect={() => act('stop')}>
                    <Power /> {t('Ajanı kapat')}
                  </DropdownMenu.Item>
                </>
              ) : (
                <DropdownMenu.Item className="menu-item" onSelect={() => act('start')}>
                  <Play /> {t('Başlat')}
                </DropdownMenu.Item>
              )}
              <DropdownMenu.Separator className="menu-sep" />
              <DropdownMenu.Item className="menu-item" onSelect={() => setPicking(true)}>
                <History /> {t('Oturumlar (eski konuşmadan devam et)')}
              </DropdownMenu.Item>
              <DropdownMenu.Item className="menu-item" onSelect={() => void newSession()}>
                <SquarePen /> {t('Yeni oturum')}
              </DropdownMenu.Item>
              <DropdownMenu.Separator className="menu-sep" />
              <DropdownMenu.Item className="menu-item" onSelect={() => setEditing(true)}>
                <Settings2 /> {t('Araç, model ve yetki')}
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        {editing && <AgentSettings project={project} role={role} onClose={() => setEditing(false)} />}
        {picking && <SessionPicker project={project} role={role} onClose={() => setPicking(false)} />}
      </div>
      {status.activity && (
        // What the agent is doing, one line; a tap shows all of it.
        <button className={`ab-line s-${status.state} ${lineOpen ? 'open' : ''}`} onClick={() => setLineOpen(!lineOpen)}>
          {status.activity}
          {status.state === 'working' && status.tool && <Clock since={status.tool.since} />}
        </button>
      )}
      </>
    );

  return (
    <div className={`agent-bar s-${status.state}`}>
      {/* context usage as a thin line along the top edge */}
      <div className="ab-ctx-line" aria-hidden>
        <div style={{ width: `${pct ?? 0}%` }} className={pct != null && pct > 80 ? 'hot' : ''} />
      </div>
      <Tip label={STATE_LABEL[status.state]} hint={status.detail ?? undefined}>
        <span className="ab-dot">
          <StateDot state={status.state} />
        </span>
      </Tip>
      <Tip label={modelTip[0]} hint={t('{permission} · tıkla: ajan, model ve yetki', { permission: modelTip[1] })}>
        <button className={`ab-pill ${perm?.dangerous ? 'danger' : ''}`} onClick={() => setEditing(true)}>
          <span className="ab-pill-role">{ROLE_LABEL[role]}</span>
          <span className="ab-pill-agent">{adapter?.name ?? FALLBACK_NAME[runAdapter] ?? runAdapter}</span>
        </button>
      </Tip>
      <LinkChips status={status} />
      {status.activity ? (
        <span className={`ab-activity s-${status.state}`} title={status.activity}>
          {status.activity}
          {status.state === 'working' && status.tool && <Clock since={status.tool.since} />}
        </span>
      ) : (
        <span className="ab-activity" />
      )}
      {status.pendingRestart && (
        <Tip label={t('Ayar değişti')} hint={t('Bu tur bitince ajan aynı oturumla yeni ayarlarla yeniden başlayacak')}>
          <span className="ab-flag warn">
            <RefreshCw />
          </span>
        </Tip>
      )}
      {status.queue > 0 && (
        <Tip
          label={t('{n} mesaj sırada', { n: status.queue })}
          hint={project.hold ? t('Proje duraklatıldı: devam edince teslim edilecek (senin yazdıkların yine gider)') : t('Ajan turunu bitirince teslim edilecek')}
        >
          <span className={`ab-flag ${project.hold ? 'warn' : ''}`}>
            <Mail /> {status.queue}
          </span>
        </Tip>
      )}
      {ctx && (
        <Tip
          label={
            ctx.window
              ? t('Context: {used} / {window} token', { used: fmtNum(ctx.used), window: fmtNum(ctx.window) })
              : t('Context: {used} token', { used: fmtNum(ctx.used) })
          }
          hint={t('Dolunca ajan kendiliğinden sıkıştırır')}
        >
          <span className={`ab-pct ${pct != null && pct > 80 ? 'hot' : ''}`}>{pct != null ? `${pct}%` : `${Math.round(ctx.used / 1000)}k`}</span>
        </Tip>
      )}
      <div className="actions">
        {running ? (
          <>
            <Tip label={t('Çalışan turu durdur')}>
              <button className="icon" onClick={() => act('interrupt')}>
                <Square />
              </button>
            </Tip>
            <Tip label={t("Context'i sıkıştır")} hint="/compact">
              <button className="icon" onClick={() => act('compact')}>
                <Minimize2 />
              </button>
            </Tip>
            <Tip label={t('Aynı oturumla yeniden başlat')}>
              <button className="icon" onClick={() => act('restart')}>
                <RotateCw />
              </button>
            </Tip>
            <Tip label={t('Kapat')}>
              <button className="icon" onClick={() => act('stop')}>
                <Power />
              </button>
            </Tip>
          </>
        ) : (
          <Tip label={t('Başlat')} hint={t('Kayıtlı oturumuyla açılır')}>
            <button className="icon start" onClick={() => act('start')}>
              <Play />
            </button>
          </Tip>
        )}
        <span className="ab-sep" />
        <Tip label={t('Oturumlar')} hint={t('Bu klasördeki eski bir konuşmadan devam et (SelfDrive öncesi dahil)')}>
          <button className="icon" onClick={() => setPicking(true)}>
            <History />
          </button>
        </Tip>
        <Tip label={t('Yeni oturum')} hint={t('Ajan temiz bir konuşmayla yeniden başlar')}>
          <button
            onClick={async () =>
              (await confirm({
                title: t('{role} için yeni oturum açılsın mı?', { role: ROLE_LABEL[role] }),
                description: t('Ajan önceki konuşmayı hatırlamaz. Eski oturum silinmez; Oturumlar (saat ikonu) penceresinden geri dönebilirsin.'),
                confirmLabel: t('Yeni oturum'),
              })) && act('new-session')
            }
            className="icon"
          >
            <SquarePen />
          </button>
        </Tip>
      </div>
      {editing && <AgentSettings project={project} role={role} onClose={() => setEditing(false)} />}
      {picking && <SessionPicker project={project} role={role} onClose={() => setPicking(false)} />}
    </div>
  );
}

interface SessionInfo {
  id: string;
  title: string | null;
  firstPrompt: string | null;
  lastPrompt: string | null;
  updatedAt: number;
  size: number;
  origin?: string | null;
  archived?: boolean;
  openElsewhere?: boolean;
}

function SessionPicker({ project, role, onClose }: { project: Project; role: Role; onClose: () => void }) {
  const [data, setData] = useState<{ adapter: string; current: string | null; sessions: SessionInfo[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [manual, setManual] = useState('');
  // a pasted id, link or log line: the UUID in it
  const manualId = manual.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0] ?? '';
  const confirm = useConfirm();
  useEffect(() => {
    api('GET', `/projects/${project.id}/agents/${role}/sessions`).then(setData).catch((e) => setError(e.message));
  }, [project.id, role]);
  const pick = async (id: string) => {
    const s = data?.sessions.find((x) => x.id === id);
    if (
      s?.openElsewhere &&
      !(await confirm({
        title: s.origin
          ? t('"{title}" şu an {app} açık', { title: s.title ?? id, app: s.origin })
          : t('"{title}" şu an başka bir uygulamada açık', { title: s.title ?? id }),
        description: t('İki yer aynı konuşmaya birlikte yazarsa karışır. Önce orada kapatman önerilir.'),
        confirmLabel: t('Yine de devam et'),
        destructive: true,
      }))
    )
      return;
    setBusy(id);
    try {
      await api('POST', `/projects/${project.id}/agents/${role}/session`, { sessionId: id });
      onClose();
    } catch (e: any) {
      setError(e.message);
      setBusy(null);
    }
  };
  const size = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.ceil(n / 1e3)} KB`);
  return (
    <Modal title={t('Oturumlar')} subtitle={`${ROLE_LABEL[role]} · ${project.name}`} icon={<History />} size="lg" onClose={onClose}>
      <p className="muted small" style={{ marginTop: 0 }}>
        {data ? t('{tool} bu klasörde şu konuşmaları tutuyor (SelfDrive dışında açtıkların dahil).', { tool: data.adapter }) + ' ' : ''}
        {t("Seçtiğin oturumla ajan yeniden başlar ve oradan devam eder. Çok büyük oturumlar açılırken context'i sıkıştırılabilir.")}
      </p>
      {error && <div className="error">{error}</div>}
      {!data && !error && <div className="muted">{t('Yükleniyor…')}</div>}
      {data && !data.sessions.length && <div className="muted">{t('Bu klasör için kayıtlı oturum bulunamadı.')}</div>}
      <ul className="session-list">
        {data?.sessions.map((s) => (
          <li key={s.id} className={s.id === data.current ? 'current' : ''}>
            <div className="row">
              <b>{s.title ?? s.firstPrompt ?? s.id.slice(0, 8)}</b>
              {s.id === data.current && <span className="chip live">{t('şu anki')}</span>}
              {s.origin && <span className="chip">{s.origin}</span>}
              {s.archived && <span className="chip">{t('arşivde')}</span>}
              {s.openElsewhere && (
                <span className="chip warn-chip" title={t('Bu konuşma şu an başka bir uygulamada açık (yazma kilidi tutuluyor)')}>
                  {s.origin ? t('{app} açık', { app: s.origin }) : t('başka uygulamada açık')}
                </span>
              )}
              <span className="spacer" />
              <span className="muted small">
                {fmtDateTime(s.updatedAt, { dateStyle: 'medium', timeStyle: 'short' })} · {size(s.size)}
              </span>
            </div>
            {s.lastPrompt && <div className="muted small">{t('Son istem: {prompt}', { prompt: s.lastPrompt })}</div>}
            <div className="row">
              <code className="muted small">{s.id}</code>
              <span className="spacer" />
              <button className="primary" disabled={!!busy || s.id === data.current} onClick={() => pick(s.id)}>
                {busy === s.id ? t('Açılıyor…') : t('Bu oturumdan devam et')}
              </button>
            </div>
          </li>
        ))}
      </ul>
      <form
        className="row session-manual"
        onSubmit={(e) => {
          e.preventDefault();
          if (manualId) void pick(manualId);
        }}
      >
        <input value={manual} onChange={(e) => setManual(e.target.value)} placeholder={t('Listede yoksa oturum kimliğini yapıştır (ör. {example})', { example: '01a2316d-5c43-…' })} />
        <button type="submit" disabled={!manualId || !!busy}>
          {busy === manualId && manualId ? t('Açılıyor…') : t('Bu kimlikle devam et')}
        </button>
      </form>
    </Modal>
  );
}
