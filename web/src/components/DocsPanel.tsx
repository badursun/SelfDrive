import { useEffect, useRef, useState } from 'react';
import { FilePlus2, FileText, FolderSearch, Link2, Loader2, PenLine, Save, Trash2, Upload } from 'lucide-react';
import type { Project } from '../../../server/types.ts';
import { api } from '../api.ts';
import { Modal, ModalFooter } from './bits.tsx';
import { useAlert, useConfirm } from './ui.tsx';
import { t, tx } from '../i18n.tsx';

interface Doc {
  path: string;
  title: string;
  when: string;
  mandatory: boolean;
  exists: boolean;
  bytes: number;
  owned: boolean;
}

/**
 * Extra documents for the project's agents. They live in the project (docs/agents + index.json) and are listed in a
 * SelfDrive block in CLAUDE.md / AGENTS.md, so Claude, Codex and opencode all read them — inside SelfDrive or not.
 */
export function DocsPanel({ project }: { project: Project }) {
  const alert = useAlert();
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [rev, setRev] = useState(0);
  const [open, setOpen] = useState<Doc | null>(null);
  const [adding, setAdding] = useState(false);
  const base = `/projects/${project.id}/docs`;

  useEffect(() => {
    api<Doc[]>('GET', base).then(setDocs).catch((e) => alert(t('Belgeler alınamadı'), e.message));
  }, [project.id, rev]);

  return (
    <div className="side-panel">
      <div className="sp-head">
        <FileText />
        <b>{t('Belgeler')}</b>
        <span className="muted small">{docs?.length ?? 0}</span>
        <span className="spacer" />
        <button className="ghost icon" onClick={() => setAdding(true)} title={t('Belge ekle')}>
          <FilePlus2 />
        </button>
      </div>
      <div className="sp-note muted small">
        {tx(
          'Ajanların okuması gereken ek belgeler. Projede <code>{dir}</code> altında durur ve <code>{claude}</code> / <code>{agents}</code> içine otomatik listelenir: Claude, Codex ve opencode SelfDrive dışında da görür. Commit edersen ekipteki herkesin ajanları da görür.',
          { dir: 'docs/agents/', claude: 'CLAUDE.md', agents: 'AGENTS.md' },
        )}
      </div>
      <div className="sp-list">
        {!docs && <div className="muted small sp-empty">{t('Yükleniyor…')}</div>}
        {docs?.length === 0 && <div className="muted small sp-empty">{t('Henüz belge yok. ＋ ile ekle.')}</div>}
        {docs?.map((d) => (
          <div key={d.path} className={`skill on ${d.exists ? '' : 'missing'}`}>
            <div className="skill-row">
              <button className="skill-title" onClick={() => setOpen(d)} title={t('Oku / düzenle')}>
                {d.title}
              </button>
              {d.mandatory ? <span className="prio prio-k">{t('zorunlu')}</span> : <span className="chip">{t('gerekince')}</span>}
            </div>
            {d.when && <div className="skill-summary">{t('Ne zaman: {when}', { when: d.when })}</div>}
            <div className="skill-source muted small">
              <code>{d.path}</code>
              {!d.exists && <span className="warn-text"> · {t('dosya yok')}</span>}
              {!d.owned && <span> · {t('repodaki dosya')}</span>}
            </div>
          </div>
        ))}
      </div>
      {open && <DocViewer base={base} doc={open} onClose={() => setOpen(null)} onChanged={() => setRev((r) => r + 1)} />}
      {adding && <AddDocDialog base={base} onClose={() => setAdding(false)} onAdded={() => setRev((r) => r + 1)} />}
    </div>
  );
}

function WhenFields({ when, mandatory, onWhen, onMandatory }: { when: string; mandatory: boolean; onWhen: (v: string) => void; onMandatory: (v: boolean) => void }) {
  return (
    <>
      <label>
        {t('Ne zaman okunsun?')}
        <input value={when} onChange={(e) => onWhen(e.target.value)} placeholder={t('ör. ödeme/cüzdan koduna dokunmadan önce — boş: gerektiğinde')} />
      </label>
      <label className="check">
        <input type="checkbox" checked={mandatory} onChange={(e) => onMandatory(e.target.checked)} />
        {t('Zorunlu — her ajan işe başlamadan okusun')}
      </label>
    </>
  );
}

function AddDocDialog({ base, onClose, onAdded }: { base: string; onClose: () => void; onAdded: () => void }) {
  const alert = useAlert();
  const [mode, setMode] = useState<'upload' | 'write' | 'link'>('upload');
  const [files, setFiles] = useState<File[]>([]);
  const [name, setName] = useState('');
  const [content, setContent] = useState('');
  const [path, setPath] = useState('');
  const [when, setWhen] = useState('');
  const [mandatory, setMandatory] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const read = (f: File) =>
    new Promise<{ name: string; data: string }>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve({ name: f.name, data: String(r.result).split(',')[1] ?? '' });
      r.onerror = () => reject(r.error);
      r.readAsDataURL(f);
    });

  const ready = mode === 'upload' ? files.length > 0 : mode === 'write' ? name.trim() && content.trim() : path.trim();
  const add = async () => {
    setBusy(true);
    try {
      const opts = { when, mandatory };
      if (mode === 'upload') await api('POST', `${base}/upload`, { files: await Promise.all(files.map(read)), ...opts });
      else if (mode === 'write') await api('POST', `${base}/create`, { name: name.trim().endsWith('.md') ? name.trim() : `${name.trim()}.md`, content, ...opts });
      else await api('POST', `${base}/link`, { path, ...opts });
      onAdded();
      onClose();
    } catch (e: any) {
      alert(t('Eklenemedi'), e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t('Belge ekle')} subtitle={t('Ajanların okuyacağı bir belge')} icon={<FilePlus2 />} size="md" onClose={onClose}>
      <div className="seg" style={{ marginBottom: 10 }}>
        <button className={mode === 'upload' ? 'active' : ''} onClick={() => setMode('upload')}>
          <Upload /> {t('Bilgisayardan')}
        </button>
        <button className={mode === 'write' ? 'active' : ''} onClick={() => setMode('write')}>
          <PenLine /> {t('Yaz')}
        </button>
        <button className={mode === 'link' ? 'active' : ''} onClick={() => setMode('link')}>
          <Link2 /> {t('Repodaki dosya')}
        </button>
      </div>
      <div className="form">
        {mode === 'upload' && (
          <>
            <div className="row">
              <label className="file-pick">
                <input
                  ref={input}
                  type="file"
                  multiple
                  accept=".md,.markdown,.txt,.json,.yaml,.yml,.toml,.csv,.tsv,.xml,.html,.rst,.adoc"
                  onChange={(e) => setFiles([...(e.target.files ?? [])])}
                />
                <FolderSearch /> {t('Dosya seç')}
              </label>
              <span className="muted small">{files.length ? files.map((f) => f.name).join(', ') : t('md, txt, json, yaml, csv… (en çok 2 MB)')}</span>
            </div>
            <small className="muted">
              {tx('Dosyalar <code>{dir}</code> klasörüne kopyalanır; aynı adda dosya varsa üzerine yazılmaz, yeni ad verilir.', { dir: 'docs/agents/' })}
            </small>
          </>
        )}
        {mode === 'write' && (
          <>
            <label>
              {t('Dosya adı')}
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('ör. {example}', { example: 'skill-matrix' })} autoFocus />
            </label>
            <label>
              {t('İçerik (Markdown)')}
              <textarea className="doc-text" rows={10} value={content} onChange={(e) => setContent(e.target.value)} placeholder={'# Skill matrix\n…'} />
            </label>
          </>
        )}
        {mode === 'link' && (
          <>
            <label>
              {t('Proje içindeki yol')}
              <input value={path} onChange={(e) => setPath(e.target.value)} placeholder={t('ör. {example}', { example: 'docs/architecture.md' })} autoFocus />
            </label>
            <small className="muted">{t('Dosya yerinde kalır, kopyalanmaz; yalnızca listeye eklenir. Listeden çıkarınca dosyaya dokunulmaz.')}</small>
          </>
        )}
        <WhenFields when={when} mandatory={mandatory} onWhen={setWhen} onMandatory={setMandatory} />
      </div>
      <ModalFooter>
        <button onClick={onClose}>{t('Vazgeç')}</button>
        <button className="primary with-icon" disabled={!ready || busy} onClick={add}>
          {busy && <Loader2 className="spin" />} {t('Ekle')}
        </button>
      </ModalFooter>
    </Modal>
  );
}

function DocViewer({ base, doc, onClose, onChanged }: { base: string; doc: Doc; onClose: () => void; onChanged: () => void }) {
  const alert = useAlert();
  const confirm = useConfirm();
  const [title, setTitle] = useState(doc.title);
  const [when, setWhen] = useState(doc.when);
  const [mandatory, setMandatory] = useState(doc.mandatory);
  const [text, setText] = useState<string | null>(null);
  const [orig, setOrig] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<{ content: string }>('GET', `${base}/file?path=${encodeURIComponent(doc.path)}`)
      .then((r) => (setText(r.content), setOrig(r.content)))
      .catch((e) => setText(t('(okunamadı: {error})', { error: e.message })));
  }, [doc.path]);

  const metaDirty = title !== doc.title || when !== doc.when || mandatory !== doc.mandatory;
  const textDirty = text !== null && text !== orig;
  const save = async () => {
    setSaving(true);
    try {
      if (metaDirty) await api('PUT', `${base}/meta`, { path: doc.path, title, when, mandatory });
      if (textDirty) await api('PUT', `${base}/file`, { path: doc.path, content: text });
      setOrig(text ?? '');
      onChanged();
      onClose();
    } catch (e: any) {
      alert(t('Kaydedilemedi'), e.message);
    } finally {
      setSaving(false);
    }
  };
  const remove = async () => {
    const ok = await confirm({
      title: t('"{title}" listeden çıkarılsın mı?', { title: doc.title }),
      description: doc.owned
        ? t("{path} dosyası da silinir (SelfDrive kopyalamıştı). Git'e commit edildiyse geçmişten geri alabilirsin.", { path: doc.path })
        : t('{path} yerinde kalır; yalnızca ajanların listesinden çıkar.', { path: doc.path }),
      confirmLabel: doc.owned ? t('Çıkar ve sil') : t('Listeden çıkar'),
      destructive: doc.owned,
    });
    if (!ok) return;
    try {
      await api('DELETE', `${base}?path=${encodeURIComponent(doc.path)}`);
      onChanged();
      onClose();
    } catch (e: any) {
      alert(t('Çıkarılamadı'), e.message);
    }
  };

  return (
    <Modal title={doc.title || doc.path} subtitle={doc.path} icon={<FileText />} size="lg" onClose={onClose} onSubmit={() => (metaDirty || textDirty) && !saving && void save()}>
      <div className="form">
        <label>
          {t('Başlık')}
          <input value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <WhenFields when={when} mandatory={mandatory} onWhen={setWhen} onMandatory={setMandatory} />
        <textarea className="doc-text" spellCheck={false} rows={18} value={text ?? t('Yükleniyor…')} disabled={text === null} onChange={(e) => setText(e.target.value)} />
      </div>
      <ModalFooter
        start={
          <button className="ghost danger with-icon" onClick={remove}>
            <Trash2 /> {doc.owned ? t('Sil') : t('Listeden çıkar')}
          </button>
        }
      >
        {(metaDirty || textDirty) && <span className="warn-text small">{t('kaydedilmedi')}</span>}
        <button onClick={onClose}>{metaDirty || textDirty ? t('Vazgeç') : t('Kapat')}</button>
        <button className="primary with-icon" disabled={!(metaDirty || textDirty) || saving} onClick={save}>
          <Save /> {t('Kaydet')}
        </button>
      </ModalFooter>
    </Modal>
  );
}
