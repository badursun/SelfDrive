import { useEffect, useState } from 'react';
import type { AgentBrief, GlobalSettings, Project, Role } from '../../../server/types.ts';
import { api, disconnect } from '../api.ts';
import { useStore } from '../store.ts';
import { chime, useEffects } from '../flash.tsx';
import { StateDot, STATE_LABEL } from './bits.tsx';
import { Coffee, Pause, Play, Plus, Power } from 'lucide-react';

export function ProjectsView({ active, onSelect, onNew }: { active: string | null; onSelect: (id: string) => void; onNew: () => void }) {
  const projects = useStore((s) => s.projects);
  const byId = useStore((s) => s.byId);
  return (
    <div className="side-view">
      <div className="side-head">
        <span>PROJELER</span>
        <button className="ghost icon" onClick={onNew} title="Proje ekle">
          <Plus />
        </button>
      </div>
      <ul className="tree">
        {projects.map((p) => {
          const st = byId[p.id];
          const live = st && (st.agents.manager.state !== 'stopped' || st.agents.developer.state !== 'stopped');
          const open = st?.tasks.filter((t) => t.status !== 'done').length ?? 0;
          return (
            <li key={p.id} className={p.id === active ? 'sel' : ''} onClick={() => onSelect(p.id)} title={p.path}>
              <div className="tree-row">
                <StateDot state={st?.agents.manager.state ?? 'stopped'} title="Yönetici" />
                <StateDot state={st?.agents.developer.state ?? 'stopped'} title="Yazılımcı" />
                <span className="tree-name">{p.name}</span>
                {p.hold && (
                  <span className="hold-tag" title={p.hold.state === 'pausing' ? 'Duraklatılıyor' : 'Duraklatıldı'}>
                    <Pause />
                  </span>
                )}
                {open > 0 && <span className="muted small">{open}</span>}
                {live ? (
                  <button
                    className="ghost mini"
                    title="Kapat (oturumlar saklanır)"
                    onClick={(e) => {
                      e.stopPropagation();
                      void api('POST', `/projects/${p.id}/pause`);
                    }}
                  >
                    <Power />
                  </button>
                ) : (
                  <button
                    className={`ghost mini ${p.running ? 'resume' : ''}`}
                    title={p.running ? 'Kaldığı yerden devam et' : 'Başlat'}
                    onClick={(e) => {
                      e.stopPropagation();
                      void api('POST', `/projects/${p.id}/run`);
                    }}
                  >
                    <Play />
                  </button>
                )}
              </div>
              <div className="tree-sub muted">
                {st ? `${STATE_LABEL[st.agents.manager.state]} · ${STATE_LABEL[st.agents.developer.state]}` : ''}
                {!live && p.running ? ' · devam edebilir' : ''}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function AgentsView({ project }: { project: Project | null }) {
  const [role, setRole] = useState<Role>('manager');
  const [brief, setBrief] = useState<AgentBrief | null>(null);
  const [tab, setTab] = useState<'prompt' | 'tools' | 'skill'>('tools');
  const [extra, setExtra] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!project) return;
    setExtra(project.settings.instructions[role] ?? '');
    setSaved(false);
    void api<AgentBrief>('GET', `/projects/${project.id}/agents/${role}/brief`).then(setBrief).catch(() => setBrief(null));
  }, [project?.id, role, project?.settings.instructions[role], project?.settings.fullAuto]);

  if (!project) return <div className="side-view muted pad">Proje seçin.</div>;

  const save = async () => {
    await api('PATCH', `/projects/${project.id}`, {
      settings: { ...project.settings, instructions: { ...project.settings.instructions, [role]: extra } },
    });
    setSaved(true);
  };

  return (
    <div className="side-view">
      <div className="side-head">
        <span>AJANLAR · {project.name}</span>
      </div>
      <div className="seg">
        <button className={role === 'manager' ? 'active' : ''} onClick={() => setRole('manager')}>
          Yönetici
        </button>
        <button className={role === 'developer' ? 'active' : ''} onClick={() => setRole('developer')}>
          Yazılımcı
        </button>
        <button className={role === 'auditor' ? 'active' : ''} onClick={() => setRole('auditor')}>
          Denetçi
        </button>
      </div>
      <div className="pad">
        <label className="field">
          Ek talimatlar (sistem promptuna eklenir)
          <textarea rows={5} value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="ör. Testleri her zaman pnpm test ile çalıştır." />
        </label>
        <div className="row">
          <button className="primary" onClick={save} disabled={extra === (project.settings.instructions[role] ?? '')}>
            Kaydet
          </button>
          {saved && <span className="muted small">Kaydedildi; ajan boştaysa aynı oturumla yeniden başlatıldı.</span>}
        </div>
      </div>
      <div className="seg">
        <button className={tab === 'tools' ? 'active' : ''} onClick={() => setTab('tools')}>
          MCP araçları {brief ? `(${brief.tools.length})` : ''}
        </button>
        <button className={tab === 'prompt' ? 'active' : ''} onClick={() => setTab('prompt')}>
          Sistem promptu
        </button>
        <button className={tab === 'skill' ? 'active' : ''} onClick={() => setTab('skill')}>
          Skill
        </button>
      </div>
      <div className="side-scroll pad">
        {!brief && <div className="muted">Yükleniyor…</div>}
        {brief && tab === 'tools' && (
          <>
            <div className="muted small">
              MCP sunucusu <code>selfdrive</code> · {brief.mcpUrl}. Ajanın kendi MCP sunucuları da açık kalır.
            </div>
            <ul className="tool-list">
              {brief.tools.map((t) => (
                <li key={t.name}>
                  <code>{t.name}</code>
                  <div className="muted small">{t.description}</div>
                </li>
              ))}
            </ul>
          </>
        )}
        {brief && tab === 'prompt' && <pre className="brief">{brief.systemPrompt}</pre>}
        {brief && tab === 'skill' && (
          <>
            <div className="muted small">
              <code>{brief.skillPath}</code> — Claude'a plugin olarak (<code>selfdrive:selfdrive</code>), Codex'e ilk turda skill girdisi olarak, ACP
              ajanlarına ilk mesajla verilir.
            </div>
            <pre className="brief">{brief.skill}</pre>
          </>
        )}
      </div>
    </div>
  );
}

function PasswordForm() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <form
      className="form"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api('POST', '/auth/password', { current, next });
          setCurrent('');
          setNext('');
          setMsg('Parola değişti; diğer tüm oturumlar kapatıldı.');
        } catch (err: any) {
          setMsg(err.message);
        }
      }}
    >
      <input type="password" autoComplete="current-password" placeholder="Mevcut parola" value={current} onChange={(e) => setCurrent(e.target.value)} />
      <input type="password" autoComplete="new-password" placeholder="Yeni parola (en az 8)" value={next} onChange={(e) => setNext(e.target.value)} />
      <div className="row">
        <button type="submit" disabled={!current || next.length < 8}>
          Parolayı değiştir
        </button>
        <button
          type="button"
          className="ghost"
          onClick={async () => {
            await api('POST', '/auth/logout').catch(() => {});
            disconnect();
            location.reload();
          }}
        >
          Çıkış yap
        </button>
      </div>
      {msg && <small className="muted">{msg}</small>}
    </form>
  );
}

function EffectsSetting() {
  const [e, set] = useEffects();
  return (
    <div className="field effects">
      <span>Görsel ve sesli uyarılar (bu tarayıcı için)</span>
      <div className="fx-grid">
        <span />
        <b>Parlama</b>
        <b>Ses</b>
        <span />
        <span>Ajan seni beklediğinde</span>
        <input type="checkbox" checked={e.flashAlert} onChange={(x) => set({ flashAlert: x.target.checked })} />
        <input type="checkbox" checked={e.soundAlert} onChange={(x) => set({ soundAlert: x.target.checked })} />
        <button className="ghost mini-btn" onClick={() => chime('alert', e.volume)}>
          Dene
        </button>
        <span>Ajan turu başlayınca / bitince</span>
        <input type="checkbox" checked={e.flashTurn} onChange={(x) => set({ flashTurn: x.target.checked })} />
        <input type="checkbox" checked={e.soundTurn} onChange={(x) => set({ soundTurn: x.target.checked })} title="Ses yalnızca tur bitince çalar" />
        <button className="ghost mini-btn" onClick={() => chime('turn', e.volume)}>
          Dene
        </button>
      </div>
      <label className="fx-volume">
        Ses seviyesi
        <input type="range" min={0} max={1} step={0.05} value={e.volume} onChange={(x) => set({ volume: Number(x.target.value) })} />
      </label>
      <small className="muted">Tarayıcılar sesi sayfaya bir kez tıkladıktan sonra çalar. Sekme arka plandayken de çalar.</small>
    </div>
  );
}

export function SettingsView() {
  const global = useStore((s) => s.global);
  if (!global) return <div className="side-view muted pad">Yükleniyor…</div>;
  const s = global.settings;
  const save = (patch: Partial<GlobalSettings>) => api('PUT', '/global', patch);
  return (
    <div className="side-view">
      <div className="side-head">
        <span>GENEL AYARLAR</span>
      </div>
      <div className="pad form">
        <EffectsSetting />
        <label className="field">
          Ajanların dili
          <select value={s.language ?? 'Turkish'} onChange={(e) => save({ language: e.target.value })}>
            <option value="Turkish">Türkçe</option>
            <option value="English">English</option>
          </select>
          <small className="muted">Sohbet, denetçi kararları, yorumlar ve raporlar bu dilde yazılır (kod İngilizce kalır). Ajanlar bir sonraki başlangıçta okur.</small>
        </label>
        <label className="field">
          Uykuyu engelle (macOS caffeinate)
          <select value={s.caffeinate} onChange={(e) => save({ caffeinate: e.target.value as GlobalSettings['caffeinate'] })}>
            <option value="off">Kapalı</option>
            <option value="running">Bir proje çalışırken</option>
            <option value="always">SelfDrive açık olduğu sürece</option>
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={s.caffeinateDisplay} onChange={(e) => save({ caffeinateDisplay: e.target.checked })} />
          Ekranı da açık tut
        </label>
        <div className={`chip with-icon ${global.caffeinated ? 'ok' : ''}`}>{global.caffeinated ? (
            <>
              <Coffee /> Mac uyanık tutuluyor
            </>
          ) : (
            'Uyku engeli şu an kapalı'
          )}</div>
        <small className="muted">
          Kapak kapalıyken macOS yine uyuyabilir; gece çalışması için Mac'i prize takılı ve kapağı açık bırakın (ya da harici ekranla kapalı kapak modu).
        </small>
        <label className="check">
          <input type="checkbox" checked={s.autoResume} onChange={(e) => save({ autoResume: e.target.checked })} />
          SelfDrive açılınca çalışan projelere otomatik devam et
        </label>
        {'Notification' in window && Notification.permission !== 'granted' && (
          <button onClick={() => Notification.requestPermission()}>Ajan seni beklediğinde masaüstü bildirimi gönder</button>
        )}
      </div>
      <div className="side-head">
        <span>GÜVENLİK</span>
      </div>
      <div className="pad">
        <PasswordForm />
        <small className="muted">
          Parolayı unutursan bu bilgisayarda <code>node scripts/reset-password.mjs</code> çalıştır; ardından 127.0.0.1 üzerinden yenisini belirlersin.
        </small>
      </div>
    </div>
  );
}
