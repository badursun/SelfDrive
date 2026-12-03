import { useEffect, useRef, useState } from 'react';
import { FilePlus2, FileText, FolderSearch, Link2, Loader2, PenLine, Save, Trash2, Upload } from 'lucide-react';
import type { Project } from '../../../server/types.ts';
import { api } from '../api.ts';
import { Modal } from './bits.tsx';
import { useAlert, useConfirm } from './ui.tsx';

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
    api<Doc[]>('GET', base).then(setDocs).catch((e) => alert('Belgeler alınamadı', e.message));
  }, [project.id, rev]);

  return (
    <div className="side-panel">
      <div className="sp-head">
        <FileText />
        <b>Belgeler</b>
        <span className="muted small">{docs?.length ?? 0}</span>
        <span className="spacer" />
        <button className="ghost icon" onClick={() => setAdding(true)} title="Belge ekle">
          <FilePlus2 />
        </button>
      </div>
      <div className="sp-note muted small">
        Ajanların okuması gereken ek belgeler. Projede <code>docs/agents/</code> altında durur ve <code>CLAUDE.md</code> / <code>AGENTS.md</code> içine
        otomatik listelenir: Claude, Codex ve opencode SelfDrive dışında da görür. Commit edersen ekipteki herkesin ajanları da görür.
      </div>
      <div className="sp-list">
        {!docs && <div className="muted small sp-empty">Yükleniyor…</div>}
        {docs?.length === 0 && <div className="muted small sp-empty">Henüz belge yok. ＋ ile ekle.</div>}
        {docs?.map((d) => (
          <div key={d.path} className={`skill on ${d.exists ? '' : 'missing'}`}>
            <div className="skill-row">
              <button className="skill-title" onClick={() => setOpen(d)} title="Oku / düzenle">
                {d.title}
              </button>
              {d.mandatory ? <span className="prio prio-k">zorunlu</span> : <span className="chip">gerekince</span>}
            </div>
            {d.when && <div className="skill-summary">Ne zaman: {d.when}</div>}
            <div className="skill-source muted small">
              <code>{d.path}</code>
              {!d.exists && <span className="warn-text"> · dosya yok</span>}
              {!d.owned && <span> · repodaki dosya</span>}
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
        Ne zaman okunsun?
        <input value={when} onChange={(e) => onWhen(e.target.value)} placeholder="ör. ödeme/cüzdan koduna dokunmadan önce — boş: gerektiğinde" />
      </label>
      <label className="check">
        <input type="checkbox" checked={mandatory} onChange={(e) => onMandatory(e.target.checked)} />
        Zorunlu — her ajan işe başlamadan okusun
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
      alert('Eklenemedi', e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Belge ekle" onClose={onClose}>
      <div className="seg" style={{ marginBottom: 10 }}>
        <button className={mode === 'upload' ? 'active' : ''} onClick={() => setMode('upload')}>
          <Upload /> Bilgisayardan
        </button>
        <button className={mode === 'write' ? 'active' : ''} onClick={() => setMode('write')}>
          <PenLine /> Yaz
        </button>
        <button className={mode === 'link' ? 'active' : ''} onClick={() => setMode('link')}>
          <Link2 /> Repodaki dosya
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
                <FolderSearch /> Dosya seç
              </label>
              <span className="muted small">{files.length ? files.map((f) => f.name).join(', ') : 'md, txt, json, yaml, csv… (en çok 2 MB)'}</span>
            </div>
            <small className="muted">
              Dosyalar <code>docs/agents/</code> klasörüne kopyalanır; aynı adda dosya varsa üzerine yazılmaz, yeni ad verilir.
            </small>
          </>
        )}
        {mode === 'write' && (
          <>
            <label>
              Dosya adı
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="ör. skill-matrix" autoFocus />
            </label>
            <label>
              İçerik (Markdown)
              <textarea className="doc-text" rows={10} value={content} onChange={(e) => setContent(e.target.value)} placeholder={'# Skill matrix\n…'} />
            </label>
          </>
        )}
        {mode === 'link' && (
          <>
            <label>
              Proje içindeki yol
              <input value={path} onChange={(e) => setPath(e.target.value)} placeholder="ör. docs/architecture.md" autoFocus />
            </label>
            <small className="muted">Dosya yerinde kalır, kopyalanmaz; yalnızca listeye eklenir. Listeden çıkarınca dosyaya dokunulmaz.</small>
          </>
        )}
        <WhenFields when={when} mandatory={mandatory} onWhen={setWhen} onMandatory={setMandatory} />
      </div>
      <div className="row end" style={{ marginTop: 10 }}>
        <span className="spacer" />
        <button onClick={onClose}>Vazgeç</button>
        <button className="primary with-icon" disabled={!ready || busy} onClick={add}>
          {busy && <Loader2 className="spin" />} Ekle
        </button>
      </div>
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
      .catch((e) => setText(`(okunamadı: ${e.message})`));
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
      alert('Kaydedilemedi', e.message);
    } finally {
      setSaving(false);
    }
  };
  const remove = async () => {
    const ok = await confirm({
      title: `"${doc.title}" listeden çıkarılsın mı?`,
      description: doc.owned
        ? `${doc.path} dosyası da silinir (SelfDrive kopyalamıştı). Git'e commit edildiyse geçmişten geri alabilirsin.`
        : `${doc.path} yerinde kalır; yalnızca ajanların listesinden çıkar.`,
      confirmLabel: doc.owned ? 'Çıkar ve sil' : 'Listeden çıkar',
      destructive: doc.owned,
    });
    if (!ok) return;
    try {
      await api('DELETE', `${base}?path=${encodeURIComponent(doc.path)}`);
      onChanged();
      onClose();
    } catch (e: any) {
      alert('Çıkarılamadı', e.message);
    }
  };

  return (
    <Modal title={doc.path} onClose={onClose} wide>
      <div className="form">
        <label>
          Başlık
          <input value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <WhenFields when={when} mandatory={mandatory} onWhen={setWhen} onMandatory={setMandatory} />
        <textarea className="doc-text" spellCheck={false} rows={18} value={text ?? 'Yükleniyor…'} disabled={text === null} onChange={(e) => setText(e.target.value)} />
      </div>
      <div className="row end" style={{ marginTop: 10 }}>
        <button className="ghost danger with-icon" onClick={remove}>
          <Trash2 /> {doc.owned ? 'Sil' : 'Listeden çıkar'}
        </button>
        <span className="spacer" />
        {(metaDirty || textDirty) && <span className="warn-text small">kaydedilmedi</span>}
        <button onClick={onClose}>Kapat</button>
        <button className="primary with-icon" disabled={!(metaDirty || textDirty) || saving} onClick={save}>
          <Save /> Kaydet
        </button>
      </div>
    </Modal>
  );
}
