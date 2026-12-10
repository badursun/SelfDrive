import { useEffect, useState } from 'react';
import { api, apiBlob } from '../api.ts';
import { t } from '../i18n.tsx';
import { FileText, Loader2, X } from 'lucide-react';

/**
 * Files between the user and the manager (server/files.ts). A message carries them as an "[Attached files]"
 * block of absolute paths; the chat shows the text without it and the files as previews.
 */
const BLOCK = '[Attached files]';
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;
const MAX = 20 * 1024 * 1024;

export function splitAttachments(text: string): { text: string; files: string[] } {
  const i = text.lastIndexOf(BLOCK);
  if (i < 0) return { text, files: [] };
  const files = text
    .slice(i + BLOCK.length)
    .split('\n')
    .map((l) => l.match(/^- (.+?)(?: \([^)]*\))?$/)?.[1])
    .filter((p): p is string => !!p)
    .map((p) => p.split(/[\\/]/).pop()!);
  return { text: text.slice(0, i).trimEnd(), files };
}

/** `<id>__<name>` -> name */
const display = (stored: string) => stored.replace(/^[a-z0-9]+__/, '');
const fileUrl = (projectId: string, stored: string) => `/projects/${projectId}/files/${encodeURIComponent(stored)}`;

function useBlobUrl(path: string | null) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!path) return;
    let alive = true;
    let made: string | null = null;
    apiBlob(path)
      .then((b) => {
        made = URL.createObjectURL(b);
        if (alive) setUrl(made);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [path]);
  return { url, failed };
}

async function openFile(projectId: string, stored: string, download: boolean) {
  const blob = await apiBlob(fileUrl(projectId, stored));
  const url = URL.createObjectURL(blob);
  if (download) {
    const a = document.createElement('a');
    a.href = url;
    a.download = display(stored);
    a.click();
  } else window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function Thumb({ projectId, stored }: { projectId: string; stored: string }) {
  const { url, failed } = useBlobUrl(fileUrl(projectId, stored));
  if (failed) return <FileChip projectId={projectId} stored={stored} />;
  return (
    <button className="att-thumb" title={display(stored)} onClick={() => void openFile(projectId, stored, false)}>
      {url ? <img src={url} alt={display(stored)} /> : <Loader2 className="spin" />}
    </button>
  );
}

function FileChip({ projectId, stored }: { projectId: string; stored: string }) {
  return (
    <button className="att-chip" title={t('İndir')} onClick={() => void openFile(projectId, stored, true)}>
      <FileText />
      <span>{display(stored)}</span>
    </button>
  );
}

export function AttachmentList({ projectId, files }: { projectId: string; files: string[] }) {
  if (!files.length) return null;
  return (
    <div className="att-list">
      {files.map((f) => (IMAGE.test(f) ? <Thumb key={f} projectId={projectId} stored={f} /> : <FileChip key={f} projectId={projectId} stored={f} />))}
    </div>
  );
}

export interface Pending {
  key: string;
  name: string;
  stored: string | null;
  preview: string | null;
  error: string | null;
}

const toBase64 = (f: File) =>
  new Promise<string>((ok, bad) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => bad(r.error);
    r.readAsDataURL(f);
  });

/** Files picked for the next message: uploaded at once, so sending only names them. */
export function useAttachments(projectId: string | undefined) {
  const [items, setItems] = useState<Pending[]>([]);
  const add = (list: FileList | File[]) => {
    if (!projectId) return;
    for (const file of Array.from(list).slice(0, 20)) {
      const key = `${Date.now()}-${Math.random()}`;
      const name = file.name || `screenshot-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.png`;
      const preview = file.type.startsWith('image/') ? URL.createObjectURL(file) : null;
      const set = (patch: Partial<Pending>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));
      setItems((xs) => [...xs, { key, name, stored: null, preview, error: null }]);
      if (file.size > MAX) {
        set({ error: t('20 MB sınırını aşıyor') });
        continue;
      }
      void toBase64(file)
        .then((data) => api<{ stored: string }[]>('POST', `/projects/${projectId}/files`, { files: [{ name, data }] }))
        .then(([r]) => set({ stored: r.stored }))
        .catch((e) => set({ error: e.message }));
    }
  };
  const remove = (key: string) =>
    setItems((xs) => {
      const x = xs.find((i) => i.key === key);
      if (x?.preview) URL.revokeObjectURL(x.preview);
      return xs.filter((i) => i.key !== key);
    });
  const clear = () =>
    setItems((xs) => {
      xs.forEach((x) => x.preview && URL.revokeObjectURL(x.preview));
      return [];
    });
  const uploading = items.some((x) => !x.stored && !x.error);
  const ready = items.filter((x) => x.stored).map((x) => x.stored!);
  return { items, add, remove, clear, uploading, ready, enabled: !!projectId };
}

export function PendingList({ items, remove }: { items: Pending[]; remove: (key: string) => void }) {
  if (!items.length) return null;
  return (
    <div className="att-pending">
      {items.map((x) => (
        <div key={x.key} className={`att-pend ${x.error ? 'bad' : ''}`} title={x.error ?? x.name}>
          {x.preview ? <img src={x.preview} alt="" /> : <FileText />}
          <span>{x.error ?? x.name}</span>
          {!x.stored && !x.error && <Loader2 className="spin" />}
          <button className="att-x" onClick={() => remove(x.key)} title={t('Kaldır')}>
            <X />
          </button>
        </div>
      ))}
    </div>
  );
}
