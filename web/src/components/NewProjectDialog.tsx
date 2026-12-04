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
  const [mode, setMode] = useState<'folder' | 'git'>('folder');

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
      <div className="seg np-mode">
        <button className={mode === 'folder' ? 'active' : ''} onClick={() => setMode('folder')}>
          Klasör
        </button>
        <button className={mode === 'git' ? 'active' : ''} onClick={() => setMode('git')}>
          Git adresinden
        </button>
      </div>
      {mode === 'git' ? (
        <GitClone
          projects={projects}
          plan={plan}
          setPlan={setPlan}
          onCreated={(id) => (plan && sessionStorage.setItem('selfdrive.planFor', id), onCreated(id))}
          onClose={onClose}
        />
      ) : (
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
      )}
    </Modal>
  );
}

/** Clone a repository into this machine's projects folder; shows (or creates) the machine's SSH key for access. */
function GitClone({
  projects,
  plan,
  setPlan,
  onCreated,
  onClose,
}: {
  projects: string | null;
  plan: boolean;
  setPlan: (v: boolean) => void;
  onCreated: (id: string) => void;
  onClose: () => void;
}) {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [key, setKey] = useState<{ publicKey: string | null; user: string } | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    void api<{ publicKey: string | null; user: string }>('GET', '/git/ssh-key').then(setKey).catch(() => {});
  }, []);
  const guess = url.trim().replace(/\/+$/, '').replace(/\.git$/, '').split(/[/:]/).pop() ?? '';
  const clone = async () => {
    setBusy(true);
    setErr(null);
    try {
      const p = await api<{ id: string }>('POST', '/projects/clone', { url: url.trim(), name: name.trim() || undefined });
      onCreated(p.id);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="form np-git">
      <label>
        Git adresi
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="git@github.com:kullanici/depo.git" autoFocus />
      </label>
      <label>
        Ad
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={guess || 'proje adı'} />
      </label>
      {url.trim() && projects && (
        <div className="small muted">
          <code>{projects}/{(name.trim() || guess).replace(/[^\w.-]+/g, '-')}</code> klasörüne klonlanır.
        </div>
      )}
      <section className="mesh-card np-key">
        <h4>Bu makinenin SSH anahtarı</h4>
        <div className="small muted">
          Özel depoyu klonlamak ve ajanların dal gönderebilmesi için bu anahtarı depoya ekle: GitHub'da depo → Settings → Deploy keys → Add deploy key,
          <b> Allow write access</b> işaretli. Sonra SSH adresini (git@…) kullan.
        </div>
        {key?.publicKey ? (
          <div className="mesh-row">
            <code className="cmd-line">{key.publicKey}</code>
            <button onClick={() => void navigator.clipboard?.writeText(key.publicKey!).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>
              {copied ? 'Kopyalandı' : 'Kopyala'}
            </button>
          </div>
        ) : key ? (
          <button className="with-icon" onClick={() => void api<{ publicKey: string | null; user: string }>('POST', '/git/ssh-key').then(setKey).catch((e) => setErr(e.message))}>
            Anahtar oluştur
          </button>
        ) : null}
      </section>
      <label className="check">
        <input type="checkbox" checked={plan} onChange={(e) => setPlan(e.target.checked)} /> Projelendirme sihirbazıyla başla
      </label>
      {err && <div className="error">{err}</div>}
      <div className="row end">
        <button onClick={onClose}>Vazgeç</button>
        <button className="primary" disabled={!url.trim() || busy} onClick={() => void clone()}>
          {busy ? 'Klonlanıyor…' : 'Klonla ve ekle'}
        </button>
      </div>
    </div>
  );
}
