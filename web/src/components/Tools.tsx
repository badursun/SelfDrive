import { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { CheckCircle2, CircleDashed, Download, ExternalLink, KeyRound, Loader2, RefreshCw, Trash2, Wrench, XCircle } from 'lucide-react';
import { api, onMessage, wsSend } from '../api.ts';
import { Modal, ModalFooter } from './bits.tsx';
import { useConfirm } from './ui.tsx';
import { t } from '../i18n.tsx';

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
  claude: t('Açılan bağlantıyı kendi tarayıcında aç, Claude hesabınla onayla, verilen kodu buradaki terminale yapıştır.'),
  codex: t('Terminal bir bağlantı ve kısa bir kod gösterir. Bağlantıyı kendi tarayıcında aç, ChatGPT hesabınla gir ve kodu yaz.'),
  opencode: t('Listeden sağlayıcıyı seç (ok tuşları + Enter). Abonelikle giriş bir bağlantı verir; API anahtarı da yapıştırılabilir.'),
};

const BLURB: Record<string, string> = {
  claude: t("Anthropic'in kodlama ajanı. Claude Pro/Max aboneliğinle ya da API anahtarıyla çalışır."),
  codex: t("OpenAI'ın kodlama ajanı. ChatGPT aboneliğinle ya da API anahtarıyla çalışır."),
  opencode: t('Açık kaynak kodlama ajanı; birçok model sağlayıcısıyla çalışır (kendi anahtarın ya da aboneliğin).'),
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
  const running = list?.some((x) => x.job?.state === 'running');
  useEffect(() => {
    if (!running) return;
    const id = setInterval(load, 1200);
    return () => clearInterval(id);
  }, [running, load]);

  const act = async (tool: Tool, action: 'install' | 'uninstall') => {
    setErr(null);
    if (
      action === 'uninstall' &&
      !(await confirm({
        title: t('{name} kaldırılsın mı?', { name: tool.name }),
        description: t('{machine} makinesinden kaldırılır. Bu aracı kullanan ajanlar başlatılamaz; giriş bilgilerin silinmez.', { machine: machineName }),
        confirmLabel: t('Kaldır'),
        destructive: true,
      }))
    )
      return;
    try {
      await api('POST', `/tools/${tool.id}/${action}`);
      setOpen(tool.id);
      await load();
    } catch (e: any) {
      setErr(e.message);
    }
  };

  return (
    <Modal title={t('Ajan araçları')} subtitle={machineName} icon={<Wrench />} size="lg" onClose={onClose}>
      <div className="tools">
        <p className="muted small tools-intro">
          {t(
            "SelfDrive'ın yönetebildiği ajan araçları ve bu makinedeki durumları. Eksik olanı buradan kurabilirsin; araç SelfDrive'ın kendi klasörüne kurulur, sistem genelinde bir şey değişmez. Kurulumdan sonra aracın bir kez giriş yapması gerekir.",
          )}
        </p>
        {err && <div className="mesh-err">{err}</div>}
        {!list && !err && <div className="muted small">{t('Yükleniyor…')}</div>}
        {list?.map((tool) => {
          const job = tool.job;
          const busy = job?.state === 'running';
          return (
            <div key={tool.id} className={`tool-row ${tool.installed ? 'ok' : ''}`}>
              <div className="tool-main">
                <div className="tool-head">
                  {busy ? <Loader2 className="spin" /> : tool.installed ? <CheckCircle2 className="ok-ic" /> : <CircleDashed className="muted" />}
                  <b>{tool.name}</b>
                  {tool.installed ? <span className="chip">{tool.version ?? t('kurulu')}</span> : <span className="chip off">{t('kurulu değil')}</span>}
                  {tool.managed && <span className="chip">{t('SelfDrive kurdu')}</span>}
                </div>
                <div className="small muted">{BLURB[tool.id] ?? ''}</div>
                {tool.installed && tool.bin && <div className="small muted mono-line">{tool.bin}</div>}
                {tool.installed && (
                  <div className={`small tool-login ${states?.[tool.id]?.loggedIn ? 'ok-text' : states?.[tool.id]?.loggedIn === false ? 'warn-text' : 'muted'}`}>
                    {!states
                      ? t('Giriş durumu okunuyor…')
                      : states[tool.id]?.loggedIn
                        ? `${t('Giriş yapılmış')}${states[tool.id].detail ? ` · ${states[tool.id].detail}` : ''}`
                        : states[tool.id]?.loggedIn === false
                          ? t('Giriş yapılmamış: ajan bu araçla çalışamaz')
                          : t('Giriş durumu anlaşılamadı')}
                  </div>
                )}
                {job && (
                  <div className={`tool-job s-${job.state}`}>
                    <button className="link small" onClick={() => setOpen(open === tool.id ? null : tool.id)}>
                      {job.state === 'running'
                        ? job.action === 'install'
                          ? t('Kuruluyor…')
                          : t('Kaldırılıyor…')
                        : job.state === 'ok'
                          ? job.action === 'install'
                            ? t('Kuruldu')
                            : t('Kaldırıldı')
                          : t('Olmadı: {error}', { error: job.error ?? t('hata') })}{' '}
                      · {open === tool.id ? t('günlüğü gizle') : t('günlüğü göster')}
                    </button>
                    {open === tool.id && <pre className="tool-log">{job.log.slice(-40).join('\n')}</pre>}
                  </div>
                )}
              </div>
              <div className="tool-actions">
                {tool.installed && tool.canLogin && (
                  <button className={`with-icon ${states?.[tool.id]?.loggedIn === false ? 'primary' : ''}`} onClick={() => setLogin(tool)}>
                    <KeyRound /> {states?.[tool.id]?.loggedIn ? t('Yeniden giriş') : t('Giriş yap')}
                  </button>
                )}
                {tool.installable && !tool.installed && (
                  <button className="primary with-icon" disabled={busy} onClick={() => void act(tool, 'install')}>
                    <Download /> {t('Kur')}
                  </button>
                )}
                {tool.installable && tool.installed && tool.managed && (
                  <>
                    <button className="with-icon" disabled={busy} onClick={() => void act(tool, 'install')} title={t('En son sürüme güncelle')}>
                      <RefreshCw /> {t('Güncelle')}
                    </button>
                    <button className="ghost icon danger" disabled={busy} onClick={() => void act(tool, 'uninstall')} title={t('Kaldır')}>
                      <Trash2 />
                    </button>
                  </>
                )}
                {tool.installed && !tool.managed && <span className="small muted">{t('sistemde kurulu')}</span>}
                {!tool.installable && !tool.installed && <XCircle className="muted" />}
                {tool.home && (
                  <a className="small muted" href={tool.home} target="_blank" rel="noreferrer" title={t('Aracın sayfası')}>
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
      const res = await api<{ running: boolean; exit: number | null } | null>('GET', `/tools/${tool.id}/login`).catch(() => undefined);
      if (res === undefined) return; // the machine is not answering right now; try again
      if (!res) setLost(true);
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
    <Modal title={t('{name} girişi', { name: tool.name })} subtitle={machineName} icon={<KeyRound />} size="lg" escape={false} onClose={onClose}>
      <div className="login-term">
        <p className="small muted">
          {LOGIN_HINT[tool.id] ?? ''} {t('Bu terminal {machine} makinesinde çalışıyor; giriş bilgileri o makinede kalır.', { machine: machineName })}
        </p>
        {err && <div className="mesh-err">{err}</div>}
        {lost && exit === null && (
          <div className="mesh-err">
            {t(
              'Giriş terminali {machine} makinesinde sonlandı (SelfDrive orada yeniden başlamış olabilir); ekrandaki kod artık beklenmiyor. Yeniden başlatıp yeni kodla devam et.',
              { machine: machineName },
            )}{' '}
            <button className="small-btn" onClick={() => setRun((n) => n + 1)}>
              {t('Yeniden başlat')}
            </button>
          </div>
        )}
        <div className="login-term-box" ref={host} key={run} />
        <ModalFooter
          start={exit !== null && <span className={exit === 0 ? 'ok-text' : 'warn-text'}>{exit === 0 ? t('Giriş tamamlandı.') : t('Komut {code} koduyla bitti.', { code: exit })}</span>}
        >
          <button className={exit === 0 ? 'primary' : ''} onClick={onClose}>
            {exit === null ? t('Kapat (girişi iptal et)') : t('Kapat')}
          </button>
        </ModalFooter>
      </div>
    </Modal>
  );
}
