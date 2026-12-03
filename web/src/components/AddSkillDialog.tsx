import { useState } from 'react';
import { CircleAlert, Download, FileCode2, FileText, FolderGit2, FolderOpen, HardDrive, Loader2, PenLine, ShieldCheck } from 'lucide-react';
import { api } from '../api.ts';
import { Modal } from './bits.tsx';
import { useAlert } from './ui.tsx';

interface Candidate {
  dir: string;
  name: string;
  description: string;
  files: string[];
  bytes: number;
  license: string | null;
  warnings: string[];
  scripts: string[];
  hosts: string[];
  skillMd: string;
}

/** Add a skill to the library: from GitHub (with a safety preview) or written from scratch. */
export function AddSkillDialog({ projectId, onClose, onAdded }: { projectId: string; onClose: () => void; onAdded: () => void }) {
  const alert = useAlert();
  const [mode, setMode] = useState<'github' | 'local' | 'write'>('github');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ token: string; repo: string; commit: string; candidates: Candidate[] } | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [body, setBody] = useState('');
  const [enableHere, setEnableHere] = useState(true);

  const load = async () => {
    setBusy(true);
    setPreview(null);
    try {
      const p = await api('POST', '/skills/import/preview', { url });
      setPreview(p);
      // Pre-select only what looks clean.
      setPicked(p.candidates.filter((c: Candidate) => !c.warnings.length).map((c: Candidate) => c.dir));
    } catch (e: any) {
      alert('Yüklenemedi', e.message);
    } finally {
      setBusy(false);
    }
  };

  /** Read the picked files in the browser and send them for the same preview + scan as GitHub. */
  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true);
    setPreview(null);
    try {
      const files = await Promise.all(
        [...list].map(
          (f) =>
            new Promise<{ path: string; data: string }>((resolve, reject) => {
              const r = new FileReader();
              r.onload = () => resolve({ path: (f as any).webkitRelativePath || f.name, data: String(r.result).split(',')[1] ?? '' });
              r.onerror = () => reject(r.error);
              r.readAsDataURL(f);
            }),
        ),
      );
      const p = await api('POST', '/skills/upload/preview', { files });
      setPreview(p);
      setPicked(p.candidates.filter((c: Candidate) => !c.warnings.length).map((c: Candidate) => c.dir));
    } catch (e: any) {
      alert('Yüklenemedi', e.message);
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    setBusy(true);
    try {
      if (mode !== 'write') await api('POST', '/skills/import/commit', { token: preview!.token, dirs: picked, projectId: enableHere ? projectId : null });
      else await api('POST', '/skills/create', { name, description: desc, body, projectId: enableHere ? projectId : null });
      onAdded();
      onClose();
    } catch (e: any) {
      alert('Eklenemedi', e.message);
    } finally {
      setBusy(false);
    }
  };

  const risky = preview?.candidates.filter((c) => picked.includes(c.dir) && c.warnings.length) ?? [];

  return (
    <Modal title="Skill ekle" onClose={onClose} wide>
      <div className="seg">
        <button className={mode === 'github' ? 'active' : ''} onClick={() => (setMode('github'), setPreview(null))}>
          <FolderGit2 /> GitHub'dan
        </button>
        <button className={mode === 'local' ? 'active' : ''} onClick={() => (setMode('local'), setPreview(null))}>
          <HardDrive /> Bilgisayardan
        </button>
        <button className={mode === 'write' ? 'active' : ''} onClick={() => setMode('write')}>
          <PenLine /> Kendim yazacağım
        </button>
      </div>

      {mode !== 'write' ? (
        <div className="form">
          {mode === 'local' ? (
            <>
              <div className="row">
                <label className="file-pick">
                  <input type="file" multiple {...({ webkitdirectory: '', directory: '' } as any)} onChange={(e) => void upload(e.target.files)} />
                  <FolderOpen /> Klasör seç
                </label>
                <label className="file-pick">
                  <input type="file" accept=".md,text/markdown" onChange={(e) => void upload(e.target.files)} />
                  <FileText /> SKILL.md seç
                </label>
                {busy && <Loader2 className="spin" />}
              </div>
              <small className="muted">
                Bir skill klasörü (içinde SKILL.md olan), birkaç skill içeren bir klasör ya da tek bir SKILL.md seçebilirsin. Dosyalar yüklenir, GitHub'dan
                eklemedeki gibi taranır; sen seçmeden eklenmez.
              </small>
            </>
          ) : (
          <>
          <div className="row">
            <input
              style={{ flex: 1 }}
              value={url}
              placeholder="https://github.com/sahip/depo/tree/main/skills/ad  (bir skill ya da birkaç skill içeren klasör)"
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && url.trim() && void load()}
            />
            <button className="primary with-icon" disabled={!url.trim() || busy} onClick={load}>
              {busy && !preview ? <Loader2 className="spin" /> : <Download />} Getir
            </button>
          </div>
          <small className="muted">
            SelfDrive depoyu indirir (kod çalıştırmaz), içindeki skill'leri bulur ve her birini güvenlik taramasından geçirir. Sen bakıp seçmeden hiçbir şey
            eklenmez.
          </small>
          </>
          )}
          {preview && (
            <div className="imp-list">
              <div className="muted small">
                {preview.repo}
                {preview.commit ? ` @ ${preview.commit.slice(0, 7)}` : ''} · {preview.candidates.length} skill bulundu
              </div>
              {preview.candidates.map((c) => (
                <div key={c.dir} className={`imp ${c.warnings.length ? 'risky' : 'clean'}`}>
                  <label className="imp-head">
                    <input
                      type="checkbox"
                      checked={picked.includes(c.dir)}
                      onChange={(e) => setPicked(e.target.checked ? [...picked, c.dir] : picked.filter((x) => x !== c.dir))}
                    />
                    <b>{c.name}</b>
                    <span className="chip">{c.license ?? 'lisans yok'}</span>
                    <span className="muted small">
                      {c.files.length} dosya · {Math.round(c.bytes / 1024)} KB
                    </span>
                    <span className="spacer" />
                    {c.warnings.length ? (
                      <span className="imp-flag bad">
                        <CircleAlert /> {c.warnings.length} uyarı
                      </span>
                    ) : (
                      <span className="imp-flag ok">
                        <ShieldCheck /> temiz
                      </span>
                    )}
                  </label>
                  <div className="small imp-desc">{c.description}</div>
                  {c.warnings.length > 0 && (
                    <ul className="imp-warn">
                      {c.warnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  )}
                  <div className="muted small">
                    {c.scripts.length > 0 && (
                      <>
                        <FileCode2 className="tiny-i" /> {c.scripts.length} çalıştırılabilir dosya ({c.scripts.slice(0, 4).join(', ')}
                        {c.scripts.length > 4 ? '…' : ''}) ·{' '}
                      </>
                    )}
                    bağlantılar: {c.hosts.slice(0, 5).join(', ') || 'yok'}
                    {!c.license && ' · Lisansı yok: başkasının işini paylaşacaksan dikkat.'}
                  </div>
                  <button className="ghost small-btn" onClick={() => setOpen(open === c.dir ? null : c.dir)}>
                    {open === c.dir ? 'SKILL.md gizle' : 'SKILL.md oku'}
                  </button>
                  {open === c.dir && <pre className="imp-md">{c.skillMd}</pre>}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="form">
          <label>
            Ad
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="ör. Go API Standartlarımız" />
          </label>
          <label>
            Ne zaman kullanılır? (ajanlar buna bakarak skill'i seçer)
            <input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="ör. Use when adding or changing HTTP handlers in this Go service." />
          </label>
          <label>
            İçerik (Markdown)
            <textarea rows={12} value={body} onChange={(e) => setBody(e.target.value)} placeholder={'# Kurallar\n\n- ...'} className="mono" />
          </label>
        </div>
      )}

      <div className="row end" style={{ marginTop: 10 }}>
        <label className="check small">
          <input type="checkbox" checked={enableHere} onChange={(e) => setEnableHere(e.target.checked)} /> Bu projede hemen aç
        </label>
        <span className="spacer" />
        <button onClick={onClose}>Vazgeç</button>
        <button
          className={risky.length ? 'danger' : 'primary'}
          disabled={busy || (mode !== 'write' ? !preview || !picked.length : !name.trim() || !desc.trim())}
          onClick={add}
          title={risky.length ? 'Seçilenlerden bazılarında uyarı var' : undefined}
        >
          {mode !== 'write' ? `${picked.length || ''} skill ekle${risky.length ? ' (uyarılara rağmen)' : ''}` : 'Oluştur'}
        </button>
      </div>
    </Modal>
  );
}
