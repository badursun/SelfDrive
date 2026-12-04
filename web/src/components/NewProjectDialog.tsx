import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { Modal } from './bits.tsx';
import { FolderExplorer } from './FolderExplorer.tsx';

/** A folder name from a project name: lowercase, dashes, no odd characters. */
const slug = (s: string) =>
  s
    .trim()
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşü]/g, (c) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' })[c]!)
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');

export function NewProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  // this machine's projects folder (from the explorer); a name-only project goes there
  const [projects, setProjects] = useState<string | null>(null);
  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [create, setCreate] = useState(false);
  const [plan, setPlan] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [go, setGo] = useState<{ path: string } | null>(null);

  const target = path || (name.trim() && projects ? `${projects}/${slug(name)}` : '');
  const select = (p: string) => {
    setPath(p);
    if (!nameTouched) setName(p.split('/').pop() ?? '');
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
    <Modal title="Yeni proje" onClose={onClose} wide>
      <div className="form np">
        <FolderExplorer selected={path} onSelect={select} onProjects={setProjects} go={go} />
        <div className="np-fields">
          <label>
            Klasör
            <input
              value={path}
              onChange={(e) => setPath(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && path.trim() && setGo({ path: path.trim() })}
              placeholder={projects ? `${projects}/…  (yol yaz + Enter: oraya git · boş: adla oluştur)` : 'klasör yolu'}
            />
          </label>
          <label>
            Ad
            <input
              value={name}
              onChange={(e) => (setName(e.target.value), setNameTouched(true))}
              placeholder="proje adı"
            />
          </label>
        </div>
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
