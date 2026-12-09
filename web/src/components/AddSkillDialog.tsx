import { useState } from 'react';
import { CircleAlert, Download, FileCode2, FileText, FolderGit2, FolderOpen, HardDrive, Loader2, PenLine, ShieldCheck } from 'lucide-react';
import { api } from '../api.ts';
import { Modal, ModalFooter } from './bits.tsx';
import { useAlert } from './ui.tsx';
import { t } from '../i18n.tsx';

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
      alert(t('Yüklenemedi'), e.message);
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
      alert(t('Yüklenemedi'), e.message);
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
      alert(t('Eklenemedi'), e.message);
    } finally {
      setBusy(false);
    }
  };

  const risky = preview?.candidates.filter((c) => picked.includes(c.dir) && c.warnings.length) ?? [];

  return (
    <Modal title={t('Skill ekle')} subtitle={t("GitHub'dan, bilgisayardan ya da kendin yaz")} icon={<FileCode2 />} size="lg" onClose={onClose}>
      <div className="seg">
        <button className={mode === 'github' ? 'active' : ''} onClick={() => (setMode('github'), setPreview(null))}>
          <FolderGit2 /> {t("GitHub'dan")}
        </button>
        <button className={mode === 'local' ? 'active' : ''} onClick={() => (setMode('local'), setPreview(null))}>
          <HardDrive /> {t('Bilgisayardan')}
        </button>
        <button className={mode === 'write' ? 'active' : ''} onClick={() => setMode('write')}>
          <PenLine /> {t('Kendim yazacağım')}
        </button>
      </div>

      {mode !== 'write' ? (
        <div className="form">
          {mode === 'local' ? (
            <>
              <div className="row">
                <label className="file-pick">
                  <input type="file" multiple {...({ webkitdirectory: '', directory: '' } as any)} onChange={(e) => void upload(e.target.files)} />
                  <FolderOpen /> {t('Klasör seç')}
                </label>
                <label className="file-pick">
                  <input type="file" accept=".md,text/markdown" onChange={(e) => void upload(e.target.files)} />
                  <FileText /> {t('{file} seç', { file: 'SKILL.md' })}
                </label>
                {busy && <Loader2 className="spin" />}
              </div>
              <small className="muted">
                {t(
                  "Bir skill klasörü (içinde SKILL.md olan), birkaç skill içeren bir klasör ya da tek bir SKILL.md seçebilirsin. Dosyalar yüklenir, GitHub'dan eklemedeki gibi taranır; sen seçmeden eklenmez.",
                )}
              </small>
            </>
          ) : (
          <>
          <div className="row">
            <input
              style={{ flex: 1 }}
              value={url}
              placeholder={t('https://github.com/sahip/depo/tree/main/skills/ad  (bir skill ya da birkaç skill içeren klasör)')}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && url.trim() && void load()}
            />
            <button className="primary with-icon" disabled={!url.trim() || busy} onClick={load}>
              {busy && !preview ? <Loader2 className="spin" /> : <Download />} {t('Getir')}
            </button>
          </div>
          <small className="muted">
            {t(
              "SelfDrive depoyu indirir (kod çalıştırmaz), içindeki skill'leri bulur ve her birini güvenlik taramasından geçirir. Sen bakıp seçmeden hiçbir şey eklenmez.",
            )}
          </small>
          </>
          )}
          {preview && (
            <div className="imp-list">
              <div className="muted small">
                {preview.repo}
                {preview.commit ? ` @ ${preview.commit.slice(0, 7)}` : ''} · {t('{n} skill bulundu', { n: preview.candidates.length })}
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
                    <span className="chip">{c.license ?? t('lisans yok')}</span>
                    <span className="muted small">
                      {t('{n} dosya', { n: c.files.length })} · {Math.round(c.bytes / 1024)} KB
                    </span>
                    <span className="spacer" />
                    {c.warnings.length ? (
                      <span className="imp-flag bad">
                        <CircleAlert /> {t('{n} uyarı', { n: c.warnings.length })}
                      </span>
                    ) : (
                      <span className="imp-flag ok">
                        <ShieldCheck /> {t('temiz')}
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
                        <FileCode2 className="tiny-i" />{' '}
                        {t('{n} çalıştırılabilir dosya ({files})', { n: c.scripts.length, files: c.scripts.slice(0, 4).join(', ') + (c.scripts.length > 4 ? '…' : '') })} ·{' '}
                      </>
                    )}
                    {t('bağlantılar: {hosts}', { hosts: c.hosts.slice(0, 5).join(', ') || t('yok') })}
                    {!c.license && ` · ${t('Lisansı yok: başkasının işini paylaşacaksan dikkat.')}`}
                  </div>
                  <button className="ghost small-btn" onClick={() => setOpen(open === c.dir ? null : c.dir)}>
                    {open === c.dir ? t('{file} gizle', { file: 'SKILL.md' }) : t('{file} oku', { file: 'SKILL.md' })}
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
            {t('Ad')}
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('ör. Go API Standartlarımız')} />
          </label>
          <label>
            {t("Ne zaman kullanılır? (ajanlar buna bakarak skill'i seçer)")}
            <input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder={t('ör. {example}', { example: 'Use when adding or changing HTTP handlers in this Go service.' })} />
          </label>
          <label>
            {t('İçerik (Markdown)')}
            <textarea rows={12} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t('# Kurallar\n\n- ...')} className="mono" />
          </label>
        </div>
      )}

      <ModalFooter
        start={
          <label className="check small">
            <input type="checkbox" checked={enableHere} onChange={(e) => setEnableHere(e.target.checked)} /> {t('Bu projede hemen aç')}
          </label>
        }
      >
        <button onClick={onClose}>{t('Vazgeç')}</button>
        <button
          className={risky.length ? 'danger' : 'primary'}
          disabled={busy || (mode !== 'write' ? !preview || !picked.length : !name.trim() || !desc.trim())}
          onClick={add}
          title={risky.length ? t('Seçilenlerden bazılarında uyarı var') : undefined}
        >
          {mode !== 'write'
            ? risky.length
              ? t('{n} skill ekle (uyarılara rağmen)', { n: picked.length })
              : picked.length
                ? t('{n} skill ekle', { n: picked.length })
                : t('Skill ekle')
            : t('Oluştur')}
        </button>
      </ModalFooter>
    </Modal>
  );
}
