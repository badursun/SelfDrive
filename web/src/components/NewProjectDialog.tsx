import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { Modal } from './bits.tsx';
import { ArrowUp, Folder, FolderGit2, House } from 'lucide-react';

/** A folder name from a project name: lowercase, dashes, no odd characters. */
const slug = (s: string) =>
  s
    .trim()
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşü]/g, (c) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' })[c]!)
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');

export function NewProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [browse, setBrowse] = useState<{ path: string; parent: string; dirs: string[]; note?: string | null; home?: string; projects?: string } | null>(
    null,
  );
  // this machine's projects folder (the one shown first); kept when browsing elsewhere
  const [projects, setProjects] = useState<string | null>(null);
  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const [create, setCreate] = useState(false);
  const [plan, setPlan] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const open = (p?: string) =>
    api('GET', `/dirs${p ? `?path=${encodeURIComponent(p)}` : ''}`)
      .then((b) => {
        setBrowse(b);
        if (b.projects) setProjects(b.projects);
      })
      .catch((e) => setError(e.message));
  // no folder picked, only a name: a new folder for it in this machine's projects folder
  const target = path || (name.trim() && projects ? `${projects}/${slug(name)}` : '');

  useEffect(() => {
    void open();
  }, []);

  const pick = (dir: string) => {
    setPath(dir);
    if (!name) setName(dir.split('/').pop() ?? '');
  };

  const submit = async () => {
    setError(null);
    try {
      const p = await api('POST', '/projects', { name, path: target, create: create || !path });
      // The project view opens the Projelendirme wizard for it once.
      if (plan) sessionStorage.setItem('selfdrive.planFor', p.id);
      onCreated(p.id);
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <Modal title="Yeni proje" onClose={onClose}>
      <div className="form">
        <label>
          Klasör
          <input value={path} onChange={(e) => setPath(e.target.value)} placeholder={projects ? `${projects}/…` : 'klasör yolu'} autoFocus />
        </label>
        <div className="browser-quick">
          {browse?.projects && (
            <button className="ghost with-icon" onClick={() => open(browse.projects)} title={browse.projects}>
              <FolderGit2 /> Proje klasörü
            </button>
          )}
          {browse?.home && (
            <button className="ghost with-icon" onClick={() => open(browse.home)} title={browse.home}>
              <House /> Ev klasörü
            </button>
          )}
        </div>
        {browse?.note && <div className="small warn-text">{browse.note}</div>}
        {browse && (
          <div className="browser">
            <div className="browser-head">
              <button className="ghost icon" onClick={() => open(browse.parent)} title="Üst klasör">
                <ArrowUp />
              </button>
              <code>{browse.path}</code>
              <button className="ghost" onClick={() => pick(browse.path)}>
                bunu seç
              </button>
            </div>
            <ul>
              {browse.dirs.map((d) => {
                const full = `${browse.path}/${d}`;
                return (
                  <li key={d} className={path === full ? 'sel' : ''} onClick={() => pick(full)} onDoubleClick={() => open(full)}>
                    <Folder /> {d}
                  </li>
                );
              })}
            </ul>
            {!browse.dirs.length && <small className="muted">Bu klasörde alt klasör yok.</small>}
            <small>Tek tık seçer, çift tık içine girer.</small>
          </div>
        )}
        <label>
          Ad
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="proje adı" />
        </label>
        {!path && target && (
          <div className="small muted">
            Klasör seçmedin: proje <code>{target}</code> klasöründe oluşturulur.
          </div>
        )}
        <label className="check">
          <input type="checkbox" checked={create} onChange={(e) => setCreate(e.target.checked)} /> Klasör yoksa oluştur
        </label>
        <label className="check">
          <input type="checkbox" checked={plan} onChange={(e) => setPlan(e.target.checked)} /> Projelendirme sihirbazıyla başla (yönetici belgeleri ve kanbanı
          hazırlar, sen onaylayınca iş başlar)
        </label>
        {error && <div className="error">{error}</div>}
        <div className="row end">
          <button onClick={onClose}>Vazgeç</button>
          <button className="primary" disabled={!target} onClick={submit}>
            Ekle
          </button>
        </div>
      </div>
    </Modal>
  );
}
