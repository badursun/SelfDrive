import { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { CheckCircle2, CircleDashed, Download, ExternalLink, KeyRound, Loader2, RefreshCw, Trash2, XCircle } from 'lucide-react';
import { api, onMessage, wsSend } from '../api.ts';
import { Modal } from './bits.tsx';
import { useConfirm } from './ui.tsx';

interface Job {
  id: string;
  action: 'install' | 'uninstall';
  state: 'running' | 'ok' | 'error';
  startedAt: number;
  endedAt?: number;
  log: string[];
  error?: string;
}
interface Tool {
  id: string;
  name: string;
  installed: boolean;
  version: string | null;
  bin: string | null;
  managed: boolean;
  installable: boolean;
  pkg: string | null;
  canLogin: boolean;
  home: string | null;
  job: Job | null;
  term: { running: boolean } | null;
}
type LoginStates = Record<string, { loggedIn: boolean | null; detail: string }>;

const LOGIN_HINT: Record<string, string> = {
  claude: 'Açılan bağlantıyı kendi tarayıcında aç, Claude hesabınla onayla, verilen kodu buradaki terminale yapıştır.',
  codex: 'Terminal bir bağlantı ve kısa bir kod gösterir. Bağlantıyı kendi tarayıcında aç, ChatGPT hesabınla gir ve kodu yaz.',
  opencode: 'Listeden sağlayıcıyı seç (ok tuşları + Enter). Abonelikle giriş bir bağlantı verir; API anahtarı da yapıştırılabilir.',
};

const BLURB: Record<string, string> = {
  claude: 'Anthropic\'in kodlama ajanı. Claude Pro/Max aboneliğinle ya da API anahtarıyla çalışır.',
  codex: 'OpenAI\'ın kodlama ajanı. ChatGPT aboneliğinle ya da API anahtarıyla çalışır.',
  opencode: 'Açık kaynak kodlama ajanı; birçok model sağlayıcısıyla çalışır (kendi anahtarın ya da aboneliğin).',
};

/** Agent CLIs on the machine on screen (this one or a paired one): what is there, what is missing, install. */
export function ToolsModal({ onClose, machineName }: { onClose: () => void; machineName: string }) {
  const [list, setList] = useState<Tool[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [states, setStates] = useState<LoginStates | null>(null);
  const [login, setLogin] = useState<Tool | null>(null);
  const confirm = useConfirm();
  const loadStates = useCallback(() => api<LoginStates>('GET', '/tools/login-state').then(setStates).catch(() => {}), []);
  useEffect(() => void loadStates(), [loadStates]);
  const load = useCallback(() => api<Tool[]>('GET', '/tools').then(setList).catch((e) => setErr(e.message)), []);
  useEffect(() => void load(), [load]);
  // poll while something runs, so the log moves
  const running = list?.some((t) => t.job?.state === 'running');
  useEffect(() => {
    if (!running) return;
    const id = setInterval(load, 1200);
    return () => clearInterval(id);
  }, [running, load]);

  const act = async (t: Tool, action: 'install' | 'uninstall') => {
    setErr(null);
    if (
      action === 'uninstall' &&
      !(await confirm({
        title: `${t.name} kaldırılsın mı?`,
        description: `${machineName} makinesinden kaldırılır. Bu aracı kullanan ajanlar başlatılamaz; giriş bilgilerin silinmez.`,
        confirmLabel: 'Kaldır',
        destructive: true,
      }))
    )
      return;
    try {
      await api('POST', `/tools/${t.id}/${action}`);
      setOpen(t.id);
      await load();
    } catch (e: any) {
      setErr(e.message);
    }
  };

  return (
    <Modal title={`Ajan araçları · ${machineName}`} onClose={onClose} wide>
      <div className="tools">
        <p className="muted small tools-intro">
          SelfDrive'ın yönetebildiği ajan araçları ve bu makinedeki durumları. Eksik olanı buradan kurabilirsin; araç SelfDrive'ın kendi klasörüne
          kurulur, sistem genelinde bir şey değişmez. Kurulumdan sonra aracın bir kez giriş yapması gerekir.
        </p>
        {err && <div className="mesh-err">{err}</div>}
        {!list && !err && <div className="muted small">Yükleniyor…</div>}
        {list?.map((t) => {
          const job = t.job;
          const busy = job?.state === 'running';
          return (
            <div key={t.id} className={`tool-row ${t.installed ? 'ok' : ''}`}>
              <div className="tool-main">
                <div className="tool-head">
                  {busy ? <Loader2 className="spin" /> : t.installed ? <CheckCircle2 className="ok-ic" /> : <CircleDashed className="muted" />}
                  <b>{t.name}</b>
                  {t.installed ? <span className="chip">{t.version ?? 'kurulu'}</span> : <span className="chip off">kurulu değil</span>}
                  {t.managed && <span className="chip">SelfDrive kurdu</span>}
                </div>
                <div className="small muted">{BLURB[t.id] ?? ''}</div>
                {t.installed && t.bin && <div className="small muted mono-line">{t.bin}</div>}
                {t.installed && (
                  <div className={`small tool-login ${states?.[t.id]?.loggedIn ? 'ok-text' : states?.[t.id]?.loggedIn === false ? 'warn-text' : 'muted'}`}>
                    {!states
                      ? 'Giriş durumu okunuyor…'
                      : states[t.id]?.loggedIn
                        ? `Giriş yapılmış${states[t.id].detail ? ` · ${states[t.id].detail}` : ''}`
                        : states[t.id]?.loggedIn === false
                          ? 'Giriş yapılmamış: ajan bu araçla çalışamaz'
                          : 'Giriş durumu anlaşılamadı'}
                  </div>
                )}
                {job && (
                  <div className={`tool-job s-${job.state}`}>
                    <button className="link small" onClick={() => setOpen(open === t.id ? null : t.id)}>
                      {job.state === 'running'
                        ? job.action === 'install'
                          ? 'Kuruluyor…'
                          : 'Kaldırılıyor…'
                        : job.state === 'ok'
                          ? job.action === 'install'
                            ? 'Kuruldu'
                            : 'Kaldırıldı'
                          : `Olmadı: ${job.error ?? 'hata'}`}{' '}
                      · {open === t.id ? 'günlüğü gizle' : 'günlüğü göster'}
                    </button>
                    {open === t.id && <pre className="tool-log">{job.log.slice(-40).join('\n')}</pre>}
                  </div>
                )}
              </div>
              <div className="tool-actions">
                {t.installed && t.canLogin && (
                  <button className={`with-icon ${states?.[t.id]?.loggedIn === false ? 'primary' : ''}`} onClick={() => setLogin(t)}>
                    <KeyRound /> {states?.[t.id]?.loggedIn ? 'Yeniden giriş' : 'Giriş yap'}
                  </button>
                )}
                {t.installable && !t.installed && (
                  <button className="primary with-icon" disabled={busy} onClick={() => void act(t, 'install')}>
                    <Download /> Kur
                  </button>
                )}
                {t.installable && t.installed && t.managed && (
                  <>
                    <button className="with-icon" disabled={busy} onClick={() => void act(t, 'install')} title="En son sürüme güncelle">
                      <RefreshCw /> Güncelle
                    </button>
                    <button className="ghost icon danger" disabled={busy} onClick={() => void act(t, 'uninstall')} title="Kaldır">
                      <Trash2 />
                    </button>
                  </>
                )}
                {t.installed && !t.managed && <span className="small muted">sistemde kurulu</span>}
                {!t.installable && !t.installed && <XCircle className="muted" />}
                {t.home && (
                  <a className="small muted" href={t.home} target="_blank" rel="noreferrer" title="Aracın sayfası">
                    <ExternalLink />
                  </a>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {login && (
        <LoginTerminal
          tool={login}
          machineName={machineName}
          onClose={() => {
            setLogin(null);
            void loadStates();
            void load();
          }}
        />
      )}
    </Modal>
  );
}

/** The tool's sign-in, in a real terminal on that machine. */
function LoginTerminal({ tool, machineName, onClose }: { tool: Tool; machineName: string; onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [exit, setExit] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // the terminal lives on that machine; if SelfDrive restarts there, it is gone and nothing waits for the code any more
  const [lost, setLost] = useState(false);
  const [run, setRun] = useState(0);
  useEffect(() => {
    const term = new Terminal({
      fontFamily: '"JetBrains Mono", "SF Mono", Menlo, monospace',
      fontSize: 12.5,
      cursorBlink: true,
      scrollback: 5000,
      theme: { background: '#141414', foreground: '#cccccc', cursor: '#aeafad', selectionBackground: '#264f78' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current!);
    try {
      fit.fit();
    } catch {}
    const ro = new ResizeObserver(() => {
      try {
        fit.fit();
        wsSend({ type: 'tool-term-resize', id: tool.id, cols: term.cols, rows: term.rows });
      } catch {}
    });
    ro.observe(host.current!);
    const off = onMessage((m) => {
      if (m.type === 'tool-term' && m.id === tool.id) term.write(m.data);
      if (m.type === 'tool-term-exit' && m.id === tool.id) setExit(m.code);
    });
    const input = term.onData((data) => wsSend({ type: 'tool-term-input', id: tool.id, data }));
    setLost(false);
    setExit(null);
    let started = false;
    api('POST', `/tools/${tool.id}/login`, { cols: term.cols, rows: term.rows })
      .then(() => ((started = true), term.focus()))
      .catch((e) => setErr(e.message));
    const watch = setInterval(async () => {
      if (!started) return;
      const t = await api<{ running: boolean; exit: number | null } | null>('GET', `/tools/${tool.id}/login`).catch(() => undefined);
      if (t === undefined) return; // the machine is not answering right now; try again
      if (!t) setLost(true);
    }, 3000);
    return () => {
      clearInterval(watch);
      off();
      input.dispose();
      ro.disconnect();
      term.dispose();
      void api('DELETE', `/tools/${tool.id}/login`).catch(() => {});
    };
  }, [tool.id, run]);
  return (
    <Modal title={`${tool.name} · giriş · ${machineName}`} onClose={onClose} wide>
      <div className="login-term">
        <p className="small muted">
          {LOGIN_HINT[tool.id] ?? ''} Bu terminal {machineName} makinesinde çalışıyor; giriş bilgileri o makinede kalır.
        </p>
        {err && <div className="mesh-err">{err}</div>}
        {lost && exit === null && (
          <div className="mesh-err">
            Giriş terminali {machineName} makinesinde sonlandı (SelfDrive orada yeniden başlamış olabilir); ekrandaki kod artık beklenmiyor. Yeniden başlatıp yeni
            kodla devam et.{' '}
            <button className="small-btn" onClick={() => setRun((n) => n + 1)}>
              Yeniden başlat
            </button>
          </div>
        )}
        <div className="login-term-box" ref={host} key={run} />
        <div className="row end">
          {exit !== null && <span className={`small ${exit === 0 ? 'ok-text' : 'warn-text'}`}>{exit === 0 ? 'Giriş tamamlandı.' : `Komut ${exit} koduyla bitti.`}</span>}
          <span className="spacer" />
          <button className={exit === 0 ? 'primary' : ''} onClick={onClose}>
            {exit === null ? 'Kapat (girişi iptal et)' : 'Kapat'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
