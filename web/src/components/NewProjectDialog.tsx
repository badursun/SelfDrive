import { useEffect, useState } from 'react';
import { api, apiAt, machine } from '../api.ts';
import { Modal, ModalFooter } from './bits.tsx';
import { FolderPlus } from 'lucide-react';
import { FolderExplorer } from './FolderExplorer.tsx';
import { t, tx } from '../i18n.tsx';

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
    <Modal title={t('Yeni proje')} subtitle={t('Bir klasör seç ya da bir Git deposunu klonla')} icon={<FolderPlus />} size="lg" onClose={onClose}>
      <div className="seg np-mode">
        <button className={mode === 'folder' ? 'active' : ''} onClick={() => setMode('folder')}>
          {t('Klasör')}
        </button>
        <button className={mode === 'git' ? 'active' : ''} onClick={() => setMode('git')}>
          {t('Git adresinden')}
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
            {t('Klasör')}
            <input
              value={path}
              onChange={(e) => setPath(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && path.trim() && setGo({ path: path.trim() })}
              placeholder={projects ? t('{dir}/…  (yol yaz + Enter: oraya git · boş: adla oluştur)', { dir: projects }) : t('klasör yolu')}
            />
          </label>
          <label>
            {t('Ad')}
            <input
              value={name}
              onChange={(e) => (setName(e.target.value), setNameTouched(true))}
              placeholder={t('proje adı')}
            />
          </label>
        </div>
        {!path && target && (
          <div className="small muted">
            {tx('Klasör seçmedin: proje <code>{path}</code> klasöründe oluşturulur.', { path: target })}
          </div>
        )}
        <label className="check">
          <input type="checkbox" checked={create} onChange={(e) => setCreate(e.target.checked)} /> {t('Klasör yoksa oluştur')}
        </label>
        <label className="check">
          <input type="checkbox" checked={plan} onChange={(e) => setPlan(e.target.checked)} />{' '}
          {t('Projelendirme sihirbazıyla başla (yönetici belgeleri ve kanbanı hazırlar, sen onaylayınca iş başlar)')}
        </label>
        {error && <div className="error">{error}</div>}
        <ModalFooter>
          <button onClick={onClose}>{t('Vazgeç')}</button>
          <button className="primary" disabled={!target} onClick={submit}>
            {t('Ekle')}
          </button>
        </ModalFooter>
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
  const [gh, setGh] = useState<{ available: boolean; detail: string } | null>(null);
  const [step, setStep] = useState<string | null>(null);
  useEffect(() => {
    void api<{ publicKey: string | null; user: string }>('GET', '/git/ssh-key').then(setKey).catch(() => {});
    // the GitHub login of the machine you sit at, which can grant the machine on screen access
    void apiAt<{ available: boolean; detail: string }>(null, 'GET', '/git/gh').then(setGh).catch(() => setGh({ available: false, detail: '' }));
  }, []);
  const isGithub = /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)[\w.-]+\/[\w.-]+/i.test(url.trim());
  // another machine on screen + a GitHub repo + gh here: access is arranged without leaving this dialog
  const auto = !!machine && isGithub && !!gh?.available;
  const guess = url.trim().replace(/\/+$/, '').replace(/\.git$/, '').split(/[/:]/).pop() ?? '';
  const clone = async () => {
    setBusy(true);
    setErr(null);
    try {
      let cloneUrl = url.trim();
      if (auto) {
        setStep(t('Anahtar hazırlanıyor (o makinede, yalnızca bu depo için)…'));
        const k = await api<{ repo: string; publicKey: string; cloneUrl: string; title: string }>('POST', '/git/repo-key', { url: cloneUrl });
        setStep(t("GitHub'a deploy key ekleniyor (bu makinedeki gh girişinle: {repo}, yazma izinli)…", { repo: k.repo }));
        await apiAt(null, 'POST', '/git/grant', { repo: k.repo, publicKey: k.publicKey, title: k.title, peerId: machine });
        cloneUrl = k.cloneUrl;
      }
      setStep(t('Klonlanıyor…'));
      const p = await api<{ id: string }>('POST', '/projects/clone', { url: cloneUrl, name: name.trim() || guess || undefined });
      onCreated(p.id);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
      setStep(null);
    }
  };
  return (
    <div className="form np-git">
      <label>
        {t('Git adresi')}
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={t('git@github.com:kullanici/depo.git')} autoFocus />
      </label>
      <label>
        {t('Ad')}
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={guess || t('proje adı')} />
      </label>
      {url.trim() && projects && (
        <div className="small muted">
          {tx('<code>{path}</code> klasörüne klonlanır.', { path: `${projects}/${(name.trim() || guess).replace(/[^\w.-]+/g, '-')}` })}
        </div>
      )}
      {auto ? (
        <section className="mesh-card np-key auto">
          <h4>{t('Erişim: otomatik')}</h4>
          <div className="small muted">
            {tx(
              "Klonlarken o makine bu depo için kendine ayrı bir SSH anahtarı üretir; bu makinedeki GitHub girişin ({login}) onu depoya <b>yazma izinli deploy key</b> olarak ekler. GitHub'da bir şey yapman gerekmez; anahtar yalnızca bu depoya erişir. (gh oturumunu kapatırsan gh'nin eklediği anahtarlar da GitHub'dan silinir.)",
              { login: gh?.detail.replace(/^✓\s*/, '') ?? '' },
            )}
          </div>
        </section>
      ) : (
        isGithub &&
        machine &&
        gh &&
        !gh.available && (
          <div className="small muted">
            {tx('Otomatik erişim için bu makinede GitHub CLI girişi gerekir: bir terminalde <code>{cmd}</code>. Ya da aşağıdaki anahtarı elle ekle.', { cmd: 'gh auth login' })}
          </div>
        )
      )}
      <details className="np-manual" open={!auto && !!machine}>
        <summary className="small muted">{auto ? t('Elle (GitHub dışı depolar ya da kendi yönetimin)') : t('Bu makinenin SSH anahtarı')}</summary>
      <section className="mesh-card np-key">
        <h4>{t('Bu makinenin SSH anahtarı')}</h4>
        <div className="small muted">
          {tx(
            "Özel depoyu klonlamak ve ajanların dal gönderebilmesi için bu anahtarı depoya ekle: GitHub'da depo → Settings → Deploy keys → Add deploy key, <b>Allow write access</b> işaretli. Sonra SSH adresini (git@…) kullan.",
          )}
        </div>
        {key?.publicKey ? (
          <div className="mesh-row">
            <code className="cmd-line">{key.publicKey}</code>
            <button onClick={() => void navigator.clipboard?.writeText(key.publicKey!).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>
              {copied ? t('Kopyalandı') : t('Kopyala')}
            </button>
          </div>
        ) : key ? (
          <button className="with-icon" onClick={() => void api<{ publicKey: string | null; user: string }>('POST', '/git/ssh-key').then(setKey).catch((e) => setErr(e.message))}>
            {t('Anahtar oluştur')}
          </button>
        ) : null}
      </section>
      </details>
      {step && <div className="small muted">{step}</div>}
      <label className="check">
        <input type="checkbox" checked={plan} onChange={(e) => setPlan(e.target.checked)} /> {t('Projelendirme sihirbazıyla başla')}
      </label>
      {err && <div className="error">{err}</div>}
      <ModalFooter>
        <button onClick={onClose}>{t('Vazgeç')}</button>
        <button className="primary" disabled={!url.trim() || busy} onClick={() => void clone()}>
          {busy ? t('Klonlanıyor…') : t('Klonla ve ekle')}
        </button>
      </ModalFooter>
    </div>
  );
}
