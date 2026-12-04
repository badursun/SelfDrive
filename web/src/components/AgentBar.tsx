import { useEffect, useState } from 'react';
import { ROLE_LABEL_TR, type AgentConfig, type AgentStatus, type Project, type Role } from '../../../server/types.ts';
import { api } from '../api.ts';
import { useStore } from '../store.ts';
import { Modal, STATE_LABEL, StateDot } from './bits.tsx';
import { Tip, useAlert, useConfirm } from './ui.tsx';
import { History, Mail, MoreHorizontal, RefreshCw, Minimize2, Play, Power, RotateCw, Settings2, Square, SquarePen } from 'lucide-react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useNarrow } from '../narrow.ts';

/** Shown until the adapter list (which asks each CLI for its models) has loaded. */
const FALLBACK_NAME: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'opencode' };
const ROLE_LABEL: Record<Role, string> = ROLE_LABEL_TR;

export function AgentBar({ project, role, status }: { project: Project; role: Role; status: AgentStatus }) {
  const [editing, setEditing] = useState(false);
  const [picking, setPicking] = useState(false);
  const narrow = useNarrow();
  const [lineOpen, setLineOpen] = useState(false);
  const confirm = useConfirm();
  const alert = useAlert();
  const adapters = useStore((s) => s.adapters);
  const cfg = project.settings.agents[role];
  const adapter = adapters.find((a) => a.id === cfg.adapter);
  const perm = adapter?.permissions.find((p) => p.id === cfg.permission) ??
    (['bypassPermissions', 'bypass'].includes(cfg.permission) ? { id: cfg.permission, label: cfg.permission, dangerous: true } : undefined);
  const act = (action: string) => api('POST', `/projects/${project.id}/agents/${role}/${action}`).catch((e) => alert('İşlem yapılamadı', e.message));
  const running = status.state !== 'stopped' && status.state !== 'error';
  const ctx = status.context;

  const stateTip = `${STATE_LABEL[status.state]}${status.detail ? ` — ${status.detail}` : ''}`;
  const permTip = `Yetki: ${perm?.label ?? cfg.permission}`;

  const pct = ctx?.percent ?? null;
  const modelTip = [
    `${adapter?.name ?? cfg.adapter} · ${cfg.model ?? 'varsayılan model'}${cfg.effort ? ` · ${cfg.effort}` : ''}`,
    permTip,
  ];

  const newSession = async () =>
    (await confirm({
      title: `${ROLE_LABEL[role]} için yeni oturum açılsın mı?`,
      description: 'Ajan önceki konuşmayı hatırlamaz. Eski oturum silinmez; Oturumlar penceresinden geri dönebilirsin.',
      confirmLabel: 'Yeni oturum',
    })) && act('new-session');

  // Phone: the tab already names the role; keep the tool, context and one clear action, the rest in a "⋯" menu.
  if (narrow)
    return (
      <>
      <div className={`agent-bar compact s-${status.state}`}>
        <div className="ab-ctx-line" aria-hidden>
          <div style={{ width: `${pct ?? 0}%` }} className={pct != null && pct > 80 ? 'hot' : ''} />
        </div>
        <button className={`ab-tool ${perm?.dangerous ? 'danger' : ''}`} onClick={() => setEditing(true)} title={`${modelTip[0]} · ${modelTip[1]} — tıkla: değiştir`}>
          {perm?.dangerous && <span className="ab-tool-flag" aria-label="bypass: onay istemeden çalışır" />}
          <span className="ab-tool-name">{adapter?.name ?? FALLBACK_NAME[cfg.adapter] ?? cfg.adapter}</span>
        </button>
        {/* the activity line below already says what it is doing; the state only when there is none */}
        {!status.activity && <span className="ab-state">{STATE_LABEL[status.state]}</span>}
        {pct != null && <span className={`ab-pct ${pct > 80 ? 'hot' : ''}`}>{pct}%</span>}
        {status.queue > 0 && (
          <span className="ab-flag" title={`${status.queue} mesaj sırada`}>
            <Mail /> {status.queue}
          </span>
        )}
        <span className="spacer" />
        {running ? (
          status.state === 'working' && (
            <button className="ab-main" onClick={() => act('interrupt')} title="Çalışan turu durdur">
              <Square /> Durdur
            </button>
          )
        ) : (
          <button className="ab-main start" onClick={() => act('start')} title="Kayıtlı oturumuyla açılır">
            <Play /> Başlat
          </button>
        )}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button className="ab-more" aria-label="Ajan işlemleri" title="Ajan işlemleri">
              <MoreHorizontal />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className="menu" align="end" sideOffset={6}>
              <DropdownMenu.Label className="menu-label">
                {ROLE_LABEL[role]} · {STATE_LABEL[status.state]}
                {perm?.dangerous ? ' · bypass (onay istemez)' : ''}
              </DropdownMenu.Label>
              {running ? (
                <>
                  {status.state === 'working' && (
                    <DropdownMenu.Item className="menu-item" onSelect={() => act('interrupt')}>
                      <Square /> Çalışan turu durdur
                    </DropdownMenu.Item>
                  )}
                  <DropdownMenu.Item className="menu-item" onSelect={() => act('compact')}>
                    <Minimize2 /> Context'i sıkıştır
                  </DropdownMenu.Item>
                  <DropdownMenu.Item className="menu-item" onSelect={() => act('restart')}>
                    <RotateCw /> Aynı oturumla yeniden başlat
                  </DropdownMenu.Item>
                  <DropdownMenu.Item className="menu-item danger" onSelect={() => act('stop')}>
                    <Power /> Ajanı kapat
                  </DropdownMenu.Item>
                </>
              ) : (
                <DropdownMenu.Item className="menu-item" onSelect={() => act('start')}>
                  <Play /> Başlat
                </DropdownMenu.Item>
              )}
              <DropdownMenu.Separator className="menu-sep" />
              <DropdownMenu.Item className="menu-item" onSelect={() => setPicking(true)}>
                <History /> Oturumlar (eski konuşmadan devam et)
              </DropdownMenu.Item>
              <DropdownMenu.Item className="menu-item" onSelect={() => void newSession()}>
                <SquarePen /> Yeni oturum
              </DropdownMenu.Item>
              <DropdownMenu.Separator className="menu-sep" />
              <DropdownMenu.Item className="menu-item" onSelect={() => setEditing(true)}>
                <Settings2 /> Araç, model ve yetki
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
      <Tip label={modelTip[0]} hint={`${modelTip[1]} · tıkla: ajan, model ve yetki`}>
        <button className={`ab-pill ${perm?.dangerous ? 'danger' : ''}`} onClick={() => setEditing(true)}>
          <span className="ab-pill-role">{ROLE_LABEL[role]}</span>
          <span className="ab-pill-agent">{adapter?.name ?? FALLBACK_NAME[cfg.adapter] ?? cfg.adapter}</span>
        </button>
      </Tip>
      {status.activity ? (
        <span className={`ab-activity s-${status.state}`} title={status.activity}>
          {status.activity}
        </span>
      ) : (
        <span className="ab-activity" />
      )}
      {status.pendingRestart && (
        <Tip label="Ayar değişti" hint="Bu tur bitince ajan aynı oturumla yeni ayarlarla yeniden başlayacak">
          <span className="ab-flag warn">
            <RefreshCw />
          </span>
        </Tip>
      )}
      {status.queue > 0 && (
        <Tip label={`${status.queue} mesaj sırada`} hint="Ajan turunu bitirince teslim edilecek">
          <span className="ab-flag">
            <Mail /> {status.queue}
          </span>
        </Tip>
      )}
      {ctx && (
        <Tip label={`Context: ${ctx.used.toLocaleString('tr-TR')}${ctx.window ? ' / ' + ctx.window.toLocaleString('tr-TR') : ''} token`} hint="Dolunca ajan kendiliğinden sıkıştırır">
          <span className={`ab-pct ${pct != null && pct > 80 ? 'hot' : ''}`}>{pct != null ? `${pct}%` : `${Math.round(ctx.used / 1000)}k`}</span>
        </Tip>
      )}
      <div className="actions">
        {running ? (
          <>
            <Tip label="Çalışan turu durdur">
              <button className="icon" onClick={() => act('interrupt')}>
                <Square />
              </button>
            </Tip>
            <Tip label="Context'i sıkıştır" hint="/compact">
              <button className="icon" onClick={() => act('compact')}>
                <Minimize2 />
              </button>
            </Tip>
            <Tip label="Aynı oturumla yeniden başlat">
              <button className="icon" onClick={() => act('restart')}>
                <RotateCw />
              </button>
            </Tip>
            <Tip label="Kapat">
              <button className="icon" onClick={() => act('stop')}>
                <Power />
              </button>
            </Tip>
          </>
        ) : (
          <Tip label="Başlat" hint="Kayıtlı oturumuyla açılır">
            <button className="icon start" onClick={() => act('start')}>
              <Play />
            </button>
          </Tip>
        )}
        <span className="ab-sep" />
        <Tip label="Oturumlar" hint="Bu klasördeki eski bir konuşmadan devam et (SelfDrive öncesi dahil)">
          <button className="icon" onClick={() => setPicking(true)}>
            <History />
          </button>
        </Tip>
        <Tip label="Yeni oturum" hint="Ajan temiz bir konuşmayla yeniden başlar">
          <button
            onClick={async () =>
              (await confirm({
                title: `${ROLE_LABEL[role]} için yeni oturum açılsın mı?`,
                description: 'Ajan önceki konuşmayı hatırlamaz. Eski oturum silinmez; Oturumlar (saat ikonu) penceresinden geri dönebilirsin.',
                confirmLabel: 'Yeni oturum',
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

function AgentSettings({ project, role, onClose }: { project: Project; role: Role; onClose: () => void }) {
  const adapters = useStore((s) => s.adapters);
  const [cfg, setCfg] = useState<AgentConfig>(project.settings.agents[role]);
  const [customModel, setCustomModel] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const adapter = adapters.find((a) => a.id === cfg.adapter);
  const model = adapter?.models.find((m) => m.id === cfg.model);
  const efforts = model?.efforts?.length ? model.efforts : (adapter?.efforts ?? []);
  const wantView = role === 'manager' ? 'chat' : 'terminal';

  const save = async () => {
    try {
      await api('PATCH', `/projects/${project.id}`, {
        settings: { ...project.settings, agents: { ...project.settings.agents, [role]: cfg } },
      });
      onClose();
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <Modal title={`${ROLE_LABEL[role]} ayarları`} onClose={onClose}>
      <div className="form">
        <label>
          Uygulama
          <select
            value={cfg.adapter}
            onChange={(e) => {
              const a = adapters.find((x) => x.id === e.target.value)!;
              // A terminal Codex developer cannot be approved from the UI; default to never asking inside the workspace.
              const permission = a.id === 'codex' && role === 'developer' ? 'full-auto' : a.defaultPermission;
              setCfg({ adapter: a.id, model: null, effort: null, permission });
            }}
          >
            {adapters.map((a) => (
              <option key={a.id} value={a.id} disabled={!a.installed}>
                {a.name}
                {a.version ? ` (${a.version})` : ''}
                {!a.installed ? ' — kurulu değil' : ''}
                {!a.views.includes(wantView) ? ` — ${wantView === 'chat' ? 'chat' : 'terminal'} yok, ${a.views[0]} kullanılır` : ''}
              </option>
            ))}
          </select>
        </label>
        <label>
          Model
          {customModel ? (
            <input value={cfg.model ?? ''} onChange={(e) => setCfg({ ...cfg, model: e.target.value || null })} placeholder="model kimliği" />
          ) : (
            <select
              value={cfg.model ?? ''}
              onChange={(e) => {
                if (e.target.value === '__custom') return setCustomModel(true);
                setCfg({ ...cfg, model: e.target.value || null, effort: null });
              }}
            >
              <option value="">varsayılan</option>
              {adapter?.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                  {m.isDefault ? ' (varsayılan)' : ''}
                </option>
              ))}
              {cfg.model && !adapter?.models.some((m) => m.id === cfg.model) && <option value={cfg.model}>{cfg.model}</option>}
              <option value="__custom">Elle yaz…</option>
            </select>
          )}
        </label>
        {efforts.length > 0 && (
          <label>
            Düşünme seviyesi (effort)
            <select value={cfg.effort ?? ''} onChange={(e) => setCfg({ ...cfg, effort: e.target.value || null })}>
              <option value="">varsayılan</option>
              {efforts.map((e) => (
                <option key={e} value={e}>
                  {e}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Yetki modu
          <select value={cfg.permission} onChange={(e) => setCfg({ ...cfg, permission: e.target.value })}>
            {adapter?.permissions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
                {p.dangerous ? ' — tehlikeli' : ''}
              </option>
            ))}
          </select>
        </label>
        {adapter?.permissions.find((p) => p.id === cfg.permission)?.dangerous && (
          <div className="warn-box">Bu modda ajan onay sormadan komut çalıştırır ve dosya değiştirir.</div>
        )}
        <small className="muted">Kaydedince ajan çalışıyorsa aynı oturumla yeniden başlatılır.</small>
        {error && <div className="error">{error}</div>}
        <div className="row end">
          <button onClick={onClose}>Vazgeç</button>
          <button className="primary" onClick={save}>
            Kaydet
          </button>
        </div>
      </div>
    </Modal>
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
  const confirm = useConfirm();
  useEffect(() => {
    api('GET', `/projects/${project.id}/agents/${role}/sessions`).then(setData).catch((e) => setError(e.message));
  }, [project.id, role]);
  const pick = async (id: string) => {
    const s = data?.sessions.find((x) => x.id === id);
    if (
      s?.openElsewhere &&
      !(await confirm({
        title: `"${s.title ?? id}" şu an ${s.origin ?? 'başka bir uygulamada'} açık`,
        description: 'İki yer aynı konuşmaya birlikte yazarsa karışır. Önce orada kapatman önerilir.',
        confirmLabel: 'Yine de devam et',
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
    <Modal title={`${ROLE_LABEL[role]} — oturumlar`} onClose={onClose} wide>
      <p className="muted small" style={{ marginTop: 0 }}>
        {data ? `${data.adapter} bu klasörde şu konuşmaları tutuyor (SelfDrive dışında açtıkların dahil).` : ''} Seçtiğin oturumla ajan yeniden başlar ve
        oradan devam eder. Çok büyük oturumlar açılırken context'i sıkıştırılabilir.
      </p>
      {error && <div className="error">{error}</div>}
      {!data && !error && <div className="muted">Yükleniyor…</div>}
      {data && !data.sessions.length && <div className="muted">Bu klasör için kayıtlı oturum bulunamadı.</div>}
      <ul className="session-list">
        {data?.sessions.map((s) => (
          <li key={s.id} className={s.id === data.current ? 'current' : ''}>
            <div className="row">
              <b>{s.title ?? s.firstPrompt ?? s.id.slice(0, 8)}</b>
              {s.id === data.current && <span className="chip live">şu anki</span>}
              {s.origin && <span className="chip">{s.origin}</span>}
              {s.archived && <span className="chip">arşivde</span>}
              {s.openElsewhere && (
                <span className="chip warn-chip" title="Bu konuşma şu an başka bir uygulamada açık (yazma kilidi tutuluyor)">
                  {s.origin ?? 'başka uygulamada'} açık
                </span>
              )}
              <span className="spacer" />
              <span className="muted small">
                {new Date(s.updatedAt).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' })} · {size(s.size)}
              </span>
            </div>
            {s.lastPrompt && <div className="muted small">Son istem: {s.lastPrompt}</div>}
            <div className="row">
              <code className="muted small">{s.id}</code>
              <span className="spacer" />
              <button className="primary" disabled={!!busy || s.id === data.current} onClick={() => pick(s.id)}>
                {busy === s.id ? 'Açılıyor…' : 'Bu oturumdan devam et'}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
