import { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Folder, FolderGit2, House, Plus, SquareTerminal, X } from 'lucide-react';
import { api, onMessage, wsSend } from '../api.ts';
import { useStore } from '../store.ts';
import { Modal } from './bits.tsx';
import { t } from '../i18n.tsx';

interface ShellView {
  id: string;
  title: string;
  cwd: string;
  createdAt: number;
  running: boolean;
  exit: number | null;
}

/** Terminals on the machine on screen: open ones stay open (scrollback kept) after the dialog closes. */
export function TerminalsModal({ machineName, cwd, onClose }: { machineName: string; cwd?: string; onClose: () => void }) {
  const [list, setList] = useState<ShellView[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const projects = useStore((s) => s.projects);
  const opened = useRef(false);

  const load = useCallback(() => api<ShellView[]>('GET', '/shells').then((l) => (setList(l), l)), []);
  const create = useCallback(
    async (dir?: string) => {
      setErr(null);
      try {
        const s = await api<ShellView>('POST', '/shells', { cwd: dir });
        await load();
        setSel(s.id);
      } catch (e: any) {
        setErr(e.message);
      }
    },
    [load],
  );
  useEffect(() => {
    void load().then((l) => {
      if (opened.current) return;
      opened.current = true;
      // asked for a folder (e.g. "Bu projede terminal"): reuse an open one there, else open one; otherwise the last one
      const there = cwd ? l.find((x) => x.running && x.cwd === cwd) : null;
      if (cwd && !there) void create(cwd);
      else setSel((there ?? l.filter((x) => x.running).at(-1) ?? l.at(-1))?.id ?? null);
    });
    return onMessage((m) => m.type === 'shells' && void load());
  }, []);

  return (
    <Modal title={t('Terminaller')} subtitle={machineName} icon={<SquareTerminal />} size="xl" fill flush escape={false} onClose={onClose}>
      <div className="terms">
        <aside className="terms-side">
          <div className="terms-new">
            <button className="primary with-icon" onClick={() => void create()}>
              <Plus /> {t('Yeni terminal')}
            </button>
            <details>
              <summary className="small muted">{t('başka klasörde…')}</summary>
              <button className="ghost with-icon small-btn" onClick={() => void create('~')}>
                <House /> {t('Ev klasörü')}
              </button>
              {projects.map((p) => (
                <button key={p.id} className="ghost with-icon small-btn" onClick={() => void create(p.path)} title={p.path}>
                  <FolderGit2 /> {p.name}
                </button>
              ))}
            </details>
          </div>
          {err && <div className="small warn-text">{err}</div>}
          <ul className="terms-list">
            {list && !list.length && <li className="muted small pad">{t('Açık terminal yok.')}</li>}
            {list?.map((s) => (
              <li key={s.id} className={`${sel === s.id ? 'sel' : ''} ${s.running ? '' : 'done'}`} onClick={() => setSel(s.id)}>
                <SquareTerminal />
                <div className="terms-li">
                  <b>{s.title}</b>
                  <span className="small muted">
                    <Folder /> {s.cwd}
                  </span>
                  {!s.running && <span className="small muted">{t('bitti ({code})', { code: String(s.exit) })}</span>}
                </div>
                <button
                  className="ghost icon"
                  title={s.running ? t('Terminali kapat (içindeki işlem sonlanır)') : t('Listeden kaldır')}
                  onClick={(e) => (e.stopPropagation(), void api('DELETE', `/shells/${s.id}`).then(load), sel === s.id && setSel(null))}
                >
                  <X />
                </button>
              </li>
            ))}
          </ul>
          <div className="small muted terms-note">{t('Pencereyi kapatmak terminali kapatmaz; geri geldiğinde kaldığın yerdesin.')}</div>
        </aside>
        <section className="terms-main">{sel ? <ShellView key={sel} id={sel} /> : <div className="muted small pad">{t('Bir terminal seç ya da yenisini aç.')}</div>}</section>
      </div>
    </Modal>
  );
}

function ShellView({ id }: { id: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [gone, setGone] = useState<string | null>(null);
  useEffect(() => {
    const term = new Terminal({
      fontFamily: '"JetBrains Mono", "SF Mono", Menlo, monospace',
      fontSize: 12.5,
      cursorBlink: true,
      scrollback: 10000,
      theme: { background: '#141414', foreground: '#cccccc', cursor: '#aeafad', selectionBackground: '#264f78' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current!);
    const doFit = () => {
      try {
        fit.fit();
        wsSend({ type: 'shell-resize', id, cols: term.cols, rows: term.rows });
      } catch {}
    };
    const ro = new ResizeObserver(doFit);
    ro.observe(host.current!);
    let ready = false;
    const early: string[] = [];
    const off = onMessage((m) => {
      if (m.type === 'shell' && m.id === id) ready ? term.write(m.data) : early.push(m.data);
      if (m.type === 'shell-exit' && m.id === id) setGone(t('Terminal kapandı (çıkış {code}).', { code: String(m.code) }));
    });
    // scrollback first, then live output
    void api<{ buffer: string; running: boolean; exit: number | null } | null>('GET', `/shells/${id}`).then((s) => {
      if (!s) return setGone(t('Bu terminal artık yok (SelfDrive yeniden başlamış olabilir).'));
      term.write(s.buffer);
      ready = true;
      early.splice(0).forEach((d) => term.write(d));
      if (!s.running) setGone(t('Terminal kapandı (çıkış {code}).', { code: String(s.exit) }));
      doFit();
      term.focus();
    });
    const inp = term.onData((data) => wsSend({ type: 'shell-input', id, data }));
    return () => {
      off();
      inp.dispose();
      ro.disconnect();
      term.dispose();
    };
  }, [id]);
  return (
    <div className="terms-view">
      {gone && <div className="small warn-text">{gone}</div>}
      <div className="terms-box" ref={host} />
    </div>
  );
}
