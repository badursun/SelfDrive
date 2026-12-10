import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ChatItem, Project, Role, Task, TaskStatus } from '../../../server/types.ts';
import { api } from '../api.ts';
import { useStore } from '../store.ts';
import { fmtTime, t } from '../i18n.tsx';
import logo from '../assets/self-drive-logo.png';
import { AboutBody } from './About.tsx';
import { AgentIcon, AmpIcon, BoardIcon, ComputerIcon, DesktopIcon, FolderIcon } from './icons.tsx';
import { Player } from './Player.tsx';
import { RetroTerm } from './Term.tsx';
import { ContextMenu, DisplayProps, loadWall, ProjectProps, RunDialog, ShutdownDialog, wallStyle, type MenuItem } from './Extras.tsx';
import { chime } from './sound.ts';
import './retro.css';

type Kind = 'folder' | 'agent' | 'board' | 'about' | 'computer' | 'display' | 'run' | 'shutdown' | 'props' | 'player';
interface Win {
  id: string;
  kind: Kind;
  projectId?: string;
  role?: Role;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  min: boolean;
  max: boolean;
}

const ROLE: Record<Role, string> = { manager: t('Yönetici'), developer: t('Yazılımcı'), auditor: t('Denetçi') };
const STATE: Record<string, string> = {
  stopped: t('kapalı'),
  starting: t('başlıyor'),
  idle: t('boşta'),
  working: t('çalışıyor'),
  waiting: t('bekliyor'),
  error: t('hata'),
};
const COLUMNS: { id: TaskStatus; label: string }[] = [
  { id: 'backlog', label: 'Backlog' },
  { id: 'todo', label: t('Yapılacak') },
  { id: 'in_progress', label: t('Yapılıyor') },
  { id: 'review', label: t('İncelemede') },
  { id: 'blocked', label: t('Engelli') },
  { id: 'done', label: t('Bitti') },
];
const SIZE: Record<Kind, [number, number]> = {
  folder: [420, 260],
  agent: [760, 520],
  board: [860, 460],
  about: [440, 270],
  computer: [380, 260],
  display: [420, 420],
  run: [400, 190],
  shutdown: [340, 190],
  props: [380, 400],
  player: [380, 400],
};
const TASKBAR = 30;
const EXIT_BAR = 36;

let zTop = 10;

/** The 1998 desktop: projects as folders, agents and the board as windows. Mostly a viewer; messages can be sent. */
export function Desktop({ onExit }: { onExit: () => void }) {
  const projects = useStore((s) => s.projects);
  const [wins, setWins] = useState<Win[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [start, setStart] = useState(false);
  const [sub, setSub] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [wall, setWall] = useState(loadWall);
  const [byName, setByName] = useState(false);
  const [blink, setBlink] = useState(false);
  const deskRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    chime();
  }, []);

  const top = wins.filter((w) => !w.min).sort((a, b) => b.z - a.z)[0]?.id ?? null;

  const open = (kind: Kind, projectId?: string, role?: Role) => {
    const id = `${kind}:${projectId ?? ''}:${role ?? ''}`;
    setStart(false);
    setSub(null);
    setWins((ws) => {
      const have = ws.find((w) => w.id === id);
      if (have) return ws.map((w) => (w.id === id ? { ...w, min: false, z: ++zTop } : w));
      const desk = deskRef.current?.getBoundingClientRect();
      const [w, h] = SIZE[kind];
      const W = Math.min(w, (desk?.width ?? 1000) - 20);
      const H = Math.min(h, (desk?.height ?? 700) - TASKBAR - 20);
      const n = ws.length % 8;
      const x = Math.max(10, ((desk?.width ?? 1000) - W) / 2 - 120 + n * 26);
      const y = Math.max(10, ((desk?.height ?? 700) - TASKBAR - H) / 2 - 60 + n * 26);
      return [...ws, { id, kind, projectId, role, x, y, w: W, h: H, z: ++zTop, min: false, max: false }];
    });
  };
  const patch = (id: string, p: Partial<Win>) => setWins((ws) => ws.map((w) => (w.id === id ? { ...w, ...p } : w)));
  const focus = (id: string) => patch(id, { z: ++zTop, min: false });
  const close = (id: string) => setWins((ws) => ws.filter((w) => w.id !== id));

  const titleOf = (w: Win) => {
    const p = projects.find((x) => x.id === w.projectId);
    if (w.kind === 'folder') return p?.name ?? '?';
    if (w.kind === 'agent') return `${ROLE[w.role!]} - ${p?.name ?? '?'}`;
    if (w.kind === 'board') return `Kanban - ${p?.name ?? '?'}`;
    if (w.kind === 'computer') return t('Bilgisayarım');
    if (w.kind === 'display') return t('Görünüm Özellikleri');
    if (w.kind === 'player') return 'SelfAmp';
    if (w.kind === 'run') return t('Çalıştır');
    if (w.kind === 'shutdown') return t('SelfDrive\'ı kapat');
    if (w.kind === 'props') return t('{name} Özellikleri', { name: p?.name ?? '?' });
    return t('SelfDrive hakkında');
  };

  const ctx = (e: React.MouseEvent, items: MenuItem[]) => {
    e.preventDefault();
    e.stopPropagation();
    setStart(false);
    setMenu({ x: e.clientX, y: e.clientY, items });
  };
  const deskMenu = (e: React.MouseEvent) =>
    ctx(e, [
      { label: byName ? t('Simgeleri ilk sıraya döndür') : t('Simgeleri ada göre diz'), onClick: () => setByName((v) => !v) },
      { label: t('Yenile'), onClick: () => (setBlink(true), setTimeout(() => setBlink(false), 120)) },
      { sep: true },
      { label: t('Tüm pencereleri küçült'), onClick: () => setWins((ws) => ws.map((w) => ({ ...w, min: true }))), disabled: !wins.length },
      { sep: true },
      { label: t('Özellikler'), onClick: () => open('display') },
    ]);
  const iconMenu = (e: React.MouseEvent, p: Project) => {
    setSel(p.id);
    ctx(e, [
      { label: t('Aç'), bold: true, onClick: () => open('folder', p.id) },
      { label: 'Kanban', onClick: () => open('board', p.id) },
      { label: t('Yönetici ile konuş'), onClick: () => open('agent', p.id, 'manager') },
      { sep: true },
      { label: t('Özellikler'), onClick: () => open('props', p.id) },
    ]);
  };
  const taskMenu = (e: React.MouseEvent, w: Win) =>
    ctx(e, [
      { label: t('Geri yükle'), disabled: !w.min && !w.max, onClick: () => patch(w.id, { min: false, max: false, z: ++zTop }) },
      { label: t('Simge durumuna küçült'), disabled: w.min, onClick: () => patch(w.id, { min: true }) },
      { label: t('Büyüt'), disabled: w.max && !w.min, onClick: () => patch(w.id, { max: true, min: false, z: ++zTop }) },
      { sep: true },
      { label: t('Kapat'), bold: true, onClick: () => close(w.id) },
    ]);
  const run = (cmd: string): string | null => {
    const c = cmd.toLocaleLowerCase();
    const find = (name: string) => projects.find((p) => p.name.toLocaleLowerCase() === name) ?? projects.find((p) => p.name.toLocaleLowerCase().includes(name));
    if (['bilgisayarım', 'bilgisayarim', 'computer'].includes(c)) return open('computer'), null;
    if (['görünüm', 'gorunum', 'display'].includes(c)) return open('display'), null;
    if (['hakkında', 'hakkinda', 'about'].includes(c)) return open('about'), null;
    if (['selfamp', 'amp', 'winamp', 'müzik', 'muzik'].includes(c)) return open('player'), null;
    const m = c.match(/^kanban\s+(.+)$/);
    if (m) {
      const p = find(m[1]);
      return p ? (open('board', p.id), null) : t('"{name}" bulunamadı.', { name: m[1] });
    }
    const p = find(c);
    return p ? (open('folder', p.id), null) : t('"{name}" bulunamadı. Adı doğru yazdığından emin ol.', { name: cmd });
  };
  const restart = () => {
    setWins([]);
    setBlink(true);
    setTimeout(() => (setBlink(false), chime()), 900);
  };
  const icons = byName ? [...projects].sort((a, b) => a.name.localeCompare(b.name)) : projects;

  return (
    <div className="r98 r98-desktop" ref={deskRef}
      style={wallStyle(wall)}
      onMouseDown={(e) => e.target === e.currentTarget && (setSel(null), setStart(false), setSub(null))}
      onContextMenu={(e) => (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('r98-icons') ? deskMenu(e) : undefined)}
    >
      {blink && <div className="r98-blank" />}
      <button className="r98-btn r98-exit" onClick={onExit} title={t('Normal görünüme dön')}>
        {t('Normal görünüme dön')}
      </button>

      <div className="r98-icons" onMouseDown={(e) => e.target === e.currentTarget && setSel(null)}>
        <DeskIcon id="computer" label={t('Bilgisayarım')} sel={sel} setSel={setSel} onOpen={() => open('computer')}>
          <ComputerIcon />
        </DeskIcon>
        <DeskIcon id="player" label="SelfAmp" sel={sel} setSel={setSel} onOpen={() => open('player')}>
          <AmpIcon />
        </DeskIcon>
        {icons.map((p) => (
          <DeskIcon key={p.id} id={p.id} label={p.name} sel={sel} setSel={setSel} onOpen={() => open('folder', p.id)} onMenu={(e) => iconMenu(e, p)}>
            <FolderIcon />
          </DeskIcon>
        ))}
      </div>

      {wins.map((w) => (
        <Window
          key={w.id}
          win={w}
          title={titleOf(w)}
          active={w.id === top}
          onFocus={() => focus(w.id)}
          onMove={(x, y) => patch(w.id, { x, y })}
          onMin={() => patch(w.id, { min: true })}
          onMax={() => patch(w.id, { max: !w.max, z: ++zTop })}
          onClose={() => close(w.id)}
        >
          {w.kind === 'folder' && <FolderView project={projects.find((p) => p.id === w.projectId)} open={open} />}
          {w.kind === 'agent' && <AgentView projectId={w.projectId!} role={w.role!} />}
          {w.kind === 'board' && <BoardView projectId={w.projectId!} />}
          {w.kind === 'about' && <AboutBody onClose={() => close(w.id)} />}
          {w.kind === 'computer' && <ComputerView />}
          {w.kind === 'display' && <DisplayProps wall={wall} onApply={setWall} onClose={() => close(w.id)} />}
          {w.kind === 'run' && <RunDialog projects={projects} onRun={run} onClose={() => close(w.id)} />}
          {w.kind === 'shutdown' && <ShutdownDialog onExit={onExit} onRestart={restart} onClose={() => close(w.id)} />}
          {w.kind === 'player' && <Player />}
          {w.kind === 'props' && <ProjectProps project={projects.find((p) => p.id === w.projectId)} onClose={() => close(w.id)} />}
        </Window>
      ))}

      {start && (
        <div className="r98-window r98-start-menu">
          <div className="r98-start-side">
            <span>SelfDrive</span>
          </div>
          <div className="r98-start-items">
            <div className="r98-menu-item has-sub" onMouseEnter={() => setSub('programs')} onClick={() => setSub('programs')}>
              <FolderIcon /> {t('Programlar')} <span className="r98-arrow" />
              {sub === 'programs' && (
                <div className="r98-window r98-submenu">
                  {projects.map((p) => (
                    <button key={p.id} className="r98-menu-item" onClick={() => open('folder', p.id)}>
                      <FolderIcon /> {p.name}
                    </button>
                  ))}
                  {!projects.length && <div className="r98-menu-item r98-dim">{t('(Boş)')}</div>}
                  <div className="r98-menu-sep" />
                  <button className="r98-menu-item" onClick={() => open('player')}>
                    <AmpIcon /> SelfAmp
                  </button>
                </div>
              )}
            </div>
            <div className="r98-menu-item has-sub" onMouseEnter={() => setSub('settings')} onClick={() => setSub('settings')}>
              <ComputerIcon /> {t('Ayarlar')} <span className="r98-arrow" />
              {sub === 'settings' && (
                <div className="r98-window r98-submenu">
                  <button className="r98-menu-item" onClick={() => open('display')}>
                    {t('Görünüm…')}
                  </button>
                  <button className="r98-menu-item" onClick={() => open('computer')}>
                    {t('Bilgisayarım')}
                  </button>
                </div>
              )}
            </div>
            <button className="r98-menu-item" onMouseEnter={() => setSub(null)} onClick={() => open('about')}>
              <img src={logo} alt="" className="r98-menu-logo" /> {t('SelfDrive hakkında')}
            </button>
            <button className="r98-menu-item" onMouseEnter={() => setSub(null)} onClick={() => open('run')}>
              <BoardIcon /> {t('Çalıştır…')}
            </button>
            <div className="r98-menu-sep" />
            <button className="r98-menu-item" onMouseEnter={() => setSub(null)} onClick={() => open('shutdown')}>
              <ComputerIcon /> {t('Kapat…')}
            </button>
          </div>
        </div>
      )}

      <div className="r98-taskbar">
        <button className={`r98-btn r98-start ${start ? 'pressed' : ''}`} onClick={() => (setStart((s) => !s), setSub(null))}>
          {t('Başlat')}
        </button>
        <div className="r98-quick" role="toolbar" aria-label={t('Hızlı başlat')}>
          <button className="r98-quick-btn" title={t('Masaüstünü göster')} onClick={() => setWins((ws) => (ws.every((w) => w.min) ? ws.map((w) => ({ ...w, min: false })) : ws.map((w) => ({ ...w, min: true }))))}>
            <DesktopIcon />
          </button>
          <button className="r98-quick-btn" title="SelfAmp" onClick={() => open('player')}>
            <AmpIcon />
          </button>
          <button className="r98-quick-btn" title={t('Bilgisayarım')} onClick={() => open('computer')}>
            <ComputerIcon />
          </button>
          <button className="r98-quick-btn" title={t('Çalıştır…')} onClick={() => open('run')}>
            <BoardIcon />
          </button>
        </div>
        <div className="r98-tasks">
          {wins.map((w) => (
            <button
              key={w.id}
              className={`r98-btn r98-task ${w.id === top ? 'pressed' : ''}`}
              onClick={() => (w.id === top ? patch(w.id, { min: true }) : focus(w.id))}
              onContextMenu={(e) => taskMenu(e, w)}
              title={titleOf(w)}
            >
              {w.kind === 'folder' ? <FolderIcon open /> : w.kind === 'board' ? <BoardIcon /> : w.kind === 'agent' ? <AgentIcon role={w.role!} state="idle" /> : w.kind === 'player' ? <AmpIcon /> : <ComputerIcon />}
              <span>{titleOf(w)}</span>
            </button>
          ))}
        </div>
        <Clock />
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

function DeskIcon({
  id,
  label,
  sel,
  setSel,
  onOpen,
  onMenu,
  children,
}: {
  id: string;
  label: string;
  sel: string | null;
  setSel: (id: string) => void;
  onOpen: () => void;
  onMenu?: (e: React.MouseEvent) => void;
  children: ReactNode;
}) {
  return (
    <button
      className={`r98-icon ${sel === id ? 'sel' : ''}`}
      onClick={() => setSel(id)}
      onDoubleClick={onOpen}
      onContextMenu={onMenu}
      onKeyDown={(e) => e.key === 'Enter' && onOpen()}
      title={label}
    >
      {children}
      <span className="r98-icon-label">{label}</span>
    </button>
  );
}

function Clock() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);
  return <div className="r98-tray">{fmtTime(now, { hour: '2-digit', minute: '2-digit' })}</div>;
}

function Window({
  win,
  title,
  active,
  onFocus,
  onMove,
  onMin,
  onMax,
  onClose,
  children,
}: {
  win: Win;
  title: string;
  active: boolean;
  onFocus: () => void;
  onMove: (x: number, y: number) => void;
  onMin: () => void;
  onMax: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const drag = (e: React.PointerEvent) => {
    if (win.max || (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    const sx = e.clientX - win.x;
    const sy = e.clientY - win.y;
    const move = (ev: PointerEvent) => onMove(Math.max(-win.w + 60, ev.clientX - sx), Math.max(0, ev.clientY - sy));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  // Maximised windows leave the top strip to the exit button.
  const style = win.max ? { left: 0, top: EXIT_BAR, right: 0, bottom: TASKBAR, zIndex: win.z } : { left: win.x, top: win.y, width: win.w, height: win.h, zIndex: win.z };
  return (
    <div className={`r98-window r98-win ${win.min ? 'min' : ''}`} style={style} onMouseDown={onFocus} role="dialog" aria-label={title}>
      <div className={`r98-title ${active ? '' : 'inactive'}`} onPointerDown={drag} onDoubleClick={onMax}>
        <span className="r98-title-text">{title}</span>
        <button className="r98-tbtn" onClick={onMin} aria-label={t('Simge durumuna küçült')}>
          <span className="r98-glyph-min" />
        </button>
        <button className="r98-tbtn" onClick={onMax} aria-label={win.max ? t('Önceki boyut') : t('Büyüt')}>
          <span className={win.max ? 'r98-glyph-restore' : 'r98-glyph-max'} />
        </button>
        <button className="r98-tbtn r98-close" onClick={onClose} aria-label={t('Kapat')}>
          <span className="r98-glyph-close" />
        </button>
      </div>
      <div className="r98-win-body">{children}</div>
    </div>
  );
}

function FolderView({ project, open }: { project?: Project; open: (k: Kind, p?: string, r?: Role) => void }) {
  const st = useStore((s) => (project ? s.byId[project.id] : undefined));
  const [sel, setSel] = useState<string | null>(null);
  if (!project) return <div className="r98-pad">{t('Proje bulunamadı.')}</div>;
  const roles: Role[] = ['manager', 'developer', ...(project.settings.auditor ? (['auditor'] as Role[]) : [])];
  const tasks = st?.tasks ?? [];
  return (
    <div className="r98-folder">
      <div className="r98-sunken r98-folder-view">
        {roles.map((r) => (
          <DeskIcon key={r} id={r} label={`${ROLE[r]} (${STATE[st?.agents[r]?.state ?? 'stopped']})`} sel={sel} setSel={setSel} onOpen={() => open('agent', project.id, r)}>
            <AgentIcon role={r} state={st?.agents[r]?.state ?? 'stopped'} />
          </DeskIcon>
        ))}
        <DeskIcon id="board" label="Kanban" sel={sel} setSel={setSel} onOpen={() => open('board', project.id)}>
          <BoardIcon />
        </DeskIcon>
      </div>
      <div className="r98-statusbar">
        <span className="r98-sunken r98-cell">{t('{n} nesne', { n: roles.length + 1 })}</span>
        <span className="r98-sunken r98-cell grow">
          {t('{done}/{all} görev bitti', { done: tasks.filter((x) => x.status === 'done').length, all: tasks.length })}
        </span>
      </div>
    </div>
  );
}

const shown = (c: ChatItem) => c.kind !== 'reasoning' && c.text.trim();
const clip = (s: string, n = 1500) => (s.length > n ? `${s.slice(0, n)}…` : s);

function AgentView({ projectId, role }: { projectId: string; role: Role }) {
  const st = useStore((s) => s.byId[projectId]);
  const items = (st?.chat[role] ?? []).filter(shown).slice(-150);
  const agent = st?.agents[role];
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items.length, items.at(-1)?.text]);
  const send = async () => {
    const v = text.trim();
    if (!v) return;
    setBusy(true);
    setErr(null);
    try {
      await api('POST', `/projects/${projectId}/agents/${role}/message`, { text: v });
      setText('');
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="r98-agent">
      {agent?.transport === 'pty' || (agent?.transport === '-' && !items.length) ? (
        <div className="r98-sunken r98-term-wrap">
          <RetroTerm projectId={projectId} role={role} />
        </div>
      ) : (
        <div className="r98-sunken r98-log" ref={logRef}>
          {!items.length && <div className="r98-dim">{t('Henüz bir şey yok.')}</div>}
          {items.map((c) => (
            <div key={c.id} className={`r98-line k-${c.kind}`}>
              <span className="r98-ts">[{fmtTime(c.ts, { hour: '2-digit', minute: '2-digit' })}]</span>{' '}
              {c.kind === 'user' ? (
                <b>&lt;{c.from && c.from !== 'user' ? c.from : t('sen')}&gt;</b>
              ) : c.kind === 'agent' ? (
                <b>&lt;{ROLE[role]}&gt;</b>
              ) : (
                <span className="r98-dim">*</span>
              )}{' '}
              <span className="r98-msg">{clip(c.kind === 'tool' || c.kind === 'command' ? c.title || c.text : c.text)}</span>
            </div>
          ))}
        </div>
      )}
      <div className="r98-compose">
        <input
          className="r98-sunken r98-input"
          value={text}
          disabled={busy}
          placeholder={t('{role} için mesaj yaz', { role: ROLE[role] })}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && void send()}
        />
        <button className="r98-btn" disabled={busy || !text.trim()} onClick={() => void send()}>
          {t('Gönder')}
        </button>
      </div>
      <div className="r98-statusbar">
        <span className="r98-sunken r98-cell">{STATE[agent?.state ?? 'stopped']}</span>
        <span className="r98-sunken r98-cell grow">{err ?? [agent?.adapter, agent?.model].filter(Boolean).join(' · ')}</span>
      </div>
    </div>
  );
}

function BoardView({ projectId }: { projectId: string }) {
  const tasks = useStore((s) => s.byId[projectId]?.tasks ?? []);
  const [pick, setPick] = useState<Task | null>(null);
  const live = pick && tasks.find((x) => x.id === pick.id);
  return (
    <div className="r98-board">
      <div className="r98-cols">
        {COLUMNS.map((c) => {
          const list = tasks.filter((x) => x.status === c.id).sort((a, b) => a.sort - b.sort);
          return (
            <div key={c.id} className="r98-col">
              <div className="r98-col-head">
                {c.label} ({list.length})
              </div>
              <div className="r98-sunken r98-list">
                {list.map((x) => (
                  <button key={x.id} className={`r98-li ${live?.id === x.id ? 'sel' : ''}`} onClick={() => setPick(x)} title={x.title}>
                    #{x.id} {x.title}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <fieldset className="r98-group">
        <legend>{live ? `#${live.id} ${live.title}` : t('Görev ayrıntısı')}</legend>
        <div className="r98-detail">{live ? clip(live.description || t('Açıklama yok.'), 4000) : t('Bir görev seç. Pano burada salt okunur.')}</div>
      </fieldset>
    </div>
  );
}

function ComputerView() {
  const version = useStore((s) => s.release?.current.version);
  const projects = useStore((s) => s.projects);
  const byId = useStore((s) => s.byId);
  const working = projects.filter((p) => Object.values(byId[p.id]?.agents ?? {}).some((a) => a.state === 'working')).length;
  return (
    <div className="r98-pad">
      <fieldset className="r98-group">
        <legend>{t('Sistem')}</legend>
        <div>SelfDrive {version ?? ''}</div>
        <div>{navigator.platform}</div>
        <div>{t('{n} proje, {w} tanesinde çalışan ajan var', { n: projects.length, w: working })}</div>
        <div className="r98-dim">{t('Bellek: yeterince')}</div>
      </fieldset>
    </div>
  );
}
