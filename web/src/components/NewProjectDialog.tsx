import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { Modal } from './bits.tsx';
import { ArrowUp, Folder } from 'lucide-react';

export function NewProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [browse, setBrowse] = useState<{ path: string; parent: string; dirs: string[] } | null>(null);
  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const [create, setCreate] = useState(false);
  const [plan, setPlan] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const open = (p?: string) =>
    api('GET', `/dirs${p ? `?path=${encodeURIComponent(p)}` : ''}`)
      .then(setBrowse)
      .catch((e) => setError(e.message));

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
      const p = await api('POST', '/projects', { name, path, create });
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
          <input value={path} onChange={(e) => setPath(e.target.value)} placeholder="/Users/…/projects/my-app" autoFocus />
        </label>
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
            <small>Tek tık seçer, çift tık içine girer.</small>
          </div>
        )}
        <label>
          Ad
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="klasör adı" />
        </label>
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
          <button className="primary" disabled={!path} onClick={submit}>
            Ekle
          </button>
        </div>
      </div>
    </Modal>
  );
}
