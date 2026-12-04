import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, BookOpen, ChevronRight, Eye, EyeOff, File, Folder, FolderGit2, FolderPlus, GitBranch, House, Search } from 'lucide-react';
import { api } from '../api.ts';

export interface Entry {
  name: string;
  dir: boolean;
  size: number;
  mtime: number;
  git?: boolean;
  markers?: string[];
  project?: string;
}
interface Listing {
  path: string;
  parent: string;
  entries?: Entry[];
  dirs?: string[];
  truncated?: boolean;
  note?: string | null;
  home?: string;
  projects?: string;
}
interface Peek {
  path: string;
  name: string;
  folders: number;
  files: number;
  empty: boolean;
  git: boolean;
  branch: string | null;
  markers: string[];
  agentFiles: string[];
  project: string | null;
  readme: { name: string; text: string | null } | null;
  mtime: number;
}

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const ago = (t: number) => {
  if (!t) return '';
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'az önce';
  if (s < 3600) return `${Math.floor(s / 60)} dk önce`;
  if (s < 86400) return `${Math.floor(s / 3600)} sa önce`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} gün önce`;
  return new Date(t).toLocaleDateString('tr-TR', { day: '2-digit', month: 'short', year: 'numeric' });
};
const join = (a: string, b: string) => (a.endsWith('/') ? a + b : `${a}/${b}`);

/**
 * Folder explorer for the machine on screen: breadcrumb, quick places, filter, hidden files, new folder;
 * folders with git/stack hints, files greyed out; a preview of the selected folder on the right.
 * Click selects a folder, double click / Enter opens it, Backspace goes up, arrows move the selection.
 */
export function FolderExplorer({
  selected,
  onSelect,
  onProjects,
  go,
}: {
  selected: string;
  onSelect: (path: string) => void;
  onProjects?: (dir: string) => void;
  /** navigate to a path typed elsewhere (a new object each time) */
  go?: { path: string } | null;
}) {
  const [list, setList] = useState<Listing | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [hidden, setHidden] = useState(false);
  const [peek, setPeek] = useState<Peek | null>(null);
  const [newDir, setNewDir] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const crumbRef = useRef<HTMLDivElement>(null);

  const open = useCallback(
    (p?: string, h = hidden) =>
      api<Listing>('GET', `/dirs?${new URLSearchParams({ ...(p ? { path: p } : {}), ...(h ? { hidden: '1' } : {}) })}`)
        .then((l) => {
          setErr(null);
          setList(l);
          setFilter('');
          if (l.projects) onProjects?.(l.projects);
        })
        .catch((e) => setErr(e.message)),
    [hidden, onProjects],
  );
  useEffect(() => void open(), []);
  useEffect(() => {
    if (go?.path) void open(go.path);
  }, [go]);

  // older machines answer with `dirs` only
  const entries: Entry[] = useMemo(() => list?.entries ?? (list?.dirs ?? []).map((name) => ({ name, dir: true, size: 0, mtime: 0 })), [list]);
  const shown = useMemo(() => {
    const f = filter.trim().toLocaleLowerCase('tr');
    return f ? entries.filter((e) => e.name.toLocaleLowerCase('tr').includes(f)) : entries;
  }, [entries, filter]);
  const dirs = shown.filter((e) => e.dir);

  // preview follows the selection (or the folder you are in when nothing inside is selected)
  const previewPath = selected && list && (selected === list.path || selected.startsWith(join(list.path, ''))) ? selected : list?.path;
  useEffect(() => {
    if (!previewPath) return;
    let stop = false;
    api<Peek>('GET', `/dirs/peek?path=${encodeURIComponent(previewPath)}`)
      .then((p) => !stop && setPeek(p))
      .catch(() => !stop && setPeek(null));
    return () => void (stop = true);
  }, [previewPath]);

  // deep paths: keep the folder you are in visible at the end of the breadcrumb
  useEffect(() => {
    const el = crumbRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [list?.path]);
  const crumbs = useMemo(() => {
    if (!list) return [];
    const parts = list.path.split('/').filter(Boolean);
    return parts.map((p, i) => ({ name: p, path: '/' + parts.slice(0, i + 1).join('/') }));
  }, [list]);

  const onKey = (e: React.KeyboardEvent) => {
    if (!list || (e.target as HTMLElement).tagName === 'INPUT') return;
    const idx = dirs.findIndex((d) => join(list.path, d.name) === selected);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = dirs[Math.max(0, Math.min(dirs.length - 1, idx + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (n) {
        onSelect(join(list.path, n.name));
        listRef.current?.querySelector(`[data-name="${CSS.escape(n.name)}"]`)?.scrollIntoView({ block: 'nearest' });
      }
    } else if (e.key === 'Enter' && idx >= 0) {
      e.preventDefault();
      void open(join(list.path, dirs[idx].name));
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      void open(list.parent);
    }
  };

  const makeDir = async () => {
    if (!list || !newDir?.trim()) return;
    try {
      const r = await api<{ path: string }>('POST', '/dirs/mkdir', { parent: list.path, name: newDir.trim() });
      setNewDir(null);
      await open(list.path);
      onSelect(r.path);
    } catch (e: any) {
      setErr(e.message);
    }
  };

  return (
    <div className="fx" tabIndex={0} onKeyDown={onKey}>
      <div className="fx-bar">
        <button className="ghost icon" disabled={!list || list.parent === list.path} onClick={() => list && open(list.parent)} title="Üst klasör (Backspace)">
          <ArrowUp />
        </button>
        <div className="fx-crumbs" ref={crumbRef}>
          <button className="fx-crumb" onClick={() => open('/')}>
            /
          </button>
          {crumbs.map((c, i) => (
            <span key={c.path} className="fx-crumb-wrap">
              {i > 0 && <ChevronRight className="fx-sep" />}
              <button className={`fx-crumb ${i === crumbs.length - 1 ? 'cur' : ''}`} onClick={() => open(c.path)} title={c.path}>
                {c.name}
              </button>
            </span>
          ))}
        </div>
      </div>
      <div className="fx-tools">
        {list?.projects && (
          <button className="ghost with-icon" onClick={() => open(list.projects)} title={list.projects}>
            <FolderGit2 /> Proje klasörü
          </button>
        )}
        {list?.home && (
          <button className="ghost with-icon" onClick={() => open(list.home)} title={list.home}>
            <House /> Ev
          </button>
        )}
        <span className="fx-filter">
          <Search />
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="süz…" />
        </span>
        <button className="ghost icon" onClick={() => (setHidden(!hidden), void open(list?.path, !hidden))} title={hidden ? 'Gizlileri sakla' : 'Gizlileri göster'}>
          {hidden ? <EyeOff /> : <Eye />}
        </button>
        <button className="ghost with-icon" onClick={() => setNewDir(newDir === null ? '' : null)} title="Burada yeni klasör">
          <FolderPlus /> Yeni klasör
        </button>
      </div>
      {newDir !== null && (
        <div className="fx-new">
          <Folder />
          <input
            autoFocus
            value={newDir}
            placeholder="klasör adı"
            onChange={(e) => setNewDir(e.target.value)}
            onKeyDown={(e) => (e.key === 'Enter' ? void makeDir() : e.key === 'Escape' ? setNewDir(null) : null)}
          />
          <button className="primary" disabled={!newDir.trim()} onClick={() => void makeDir()}>
            Oluştur
          </button>
          <button className="ghost" onClick={() => setNewDir(null)}>
            Vazgeç
          </button>
        </div>
      )}
      {(err || list?.note) && <div className="small warn-text fx-note">{err ?? list?.note}</div>}

      <div className="fx-main">
        <ul className="fx-list" ref={listRef}>
          {!list && !err && <li className="fx-empty">Yükleniyor…</li>}
          {list && !shown.length && <li className="fx-empty">{filter ? 'Eşleşen yok.' : 'Bu klasör boş.'}</li>}
          {shown.map((e) => {
            const full = join(list!.path, e.name);
            return (
              <li
                key={e.name}
                data-name={e.name}
                className={`${e.dir ? 'dir' : 'file'} ${selected === full ? 'sel' : ''}`}
                onClick={() => e.dir && onSelect(full)}
                onDoubleClick={() => e.dir && open(full)}
                title={e.dir ? 'Tıkla: seç · çift tıkla: aç' : undefined}
              >
                {e.dir ? e.git ? <FolderGit2 className="ic git" /> : <Folder className="ic" /> : <File className="ic" />}
                <span className="fx-name">{e.name}</span>
                {e.project && <span className="fx-tag proj" title={`SelfDrive projesi: ${e.project}`}>proje</span>}
                {e.markers?.slice(0, 2).map((m) => (
                  <span key={m} className="fx-tag">
                    {m}
                  </span>
                ))}
                <span className="fx-meta">{e.dir ? ago(e.mtime) : `${size(e.size)} · ${ago(e.mtime)}`}</span>
                {e.dir && (
                  <button className="ghost icon fx-enter" onClick={(ev) => (ev.stopPropagation(), void open(full))} title="Aç">
                    <ChevronRight />
                  </button>
                )}
              </li>
            );
          })}
          {list?.truncated && <li className="fx-empty">İlk 600 öğe gösteriliyor; süzerek daralt.</li>}
        </ul>

        <aside className="fx-peek">
          {peek ? (
            <>
              <div className="fx-peek-head">
                {peek.git ? <FolderGit2 className="git" /> : <Folder />}
                <b title={peek.path}>{peek.name || '/'}</b>
              </div>
              <div className="fx-peek-path">{peek.path}</div>
              <div className="fx-peek-facts">
                {peek.project && <span className="fx-tag proj">zaten SelfDrive projesi: {peek.project}</span>}
                {peek.git && (
                  <span className="fx-tag">
                    <GitBranch /> {peek.branch}
                  </span>
                )}
                {peek.markers.map((m) => (
                  <span key={m} className="fx-tag">
                    {m}
                  </span>
                ))}
                {peek.agentFiles.map((f) => (
                  <span key={f} className="fx-tag ok">
                    {f}
                  </span>
                ))}
              </div>
              <div className="small muted">
                {peek.empty ? 'Boş klasör — yeni bir proje için uygun.' : `${peek.folders} klasör · ${peek.files} dosya · ${ago(peek.mtime)} değişti`}
              </div>
              {!peek.git && !peek.empty && <div className="small muted">Git deposu değil; ajanlar kontrol noktaları için git kullanır.</div>}
              {peek.readme?.text && (
                <div className="fx-readme">
                  <div className="small muted">
                    <BookOpen /> {peek.readme.name}
                  </div>
                  <pre>{peek.readme.text}</pre>
                </div>
              )}
            </>
          ) : (
            <div className="small muted">Bir klasör seç; içeriği burada görünür.</div>
          )}
        </aside>
      </div>
      <div className="fx-help small muted">Tıkla: seç · çift tıkla ya da Enter: aç · Backspace: üst klasör · ↑↓: gez</div>
    </div>
  );
}
