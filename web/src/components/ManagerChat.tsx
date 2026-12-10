import { useEffect, useRef, useState } from 'react';
import { type AgentStatus, type ChatItem, type Project, type Role } from '../../../server/types.ts';
import { api } from '../api.ts';
import { Markdown, timeOf } from './bits.tsx';
import { useAlert } from './ui.tsx';
import { AttachmentList, PendingList, splitAttachments, useAttachments } from './Attachments.tsx';
import { t } from '../i18n.tsx';
import {
  ArrowUp,
  Brain,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleSlash, CircleX,
  Clock,
  FilePen,
  Loader2,
  Paperclip,
  SquareTerminal,
  TriangleAlert,
  Wrench,
} from 'lucide-react';

const FROM_LABEL: Record<string, string> = {
  user: t('Sen'),
  system: 'SelfDrive',
  heartbeat: 'Heartbeat',
  developer: t('Yazılımcı'),
  trigger: t('Tetikleyici'),
  manager: t('Yönetici'),
};
const ROLE_NAME: Record<Role, string> = { manager: t('Yönetici'), developer: t('Yazılımcı'), auditor: t('Denetçi') };
const WRITE_TO: Record<Role, string> = { manager: t('Yöneticiye yaz…'), developer: t('Yazılımcıya yaz…'), auditor: t('Denetçiye yaz…') };

export function ChatList({ items, projectId }: { items: ChatItem[]; projectId?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [items]);
  return (
    <div
      className="chat-list"
      ref={ref}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
    >
      {items.length === 0 && <div className="muted center">{t('Henüz mesaj yok.')}</div>}
      {items.map((it) => (
        <ChatRow key={it.id} item={it} projectId={projectId} />
      ))}
    </div>
  );
}

function ChatRow({ item: raw, projectId }: { item: ChatItem; projectId?: string }) {
  const split = raw.kind === 'user' || raw.kind === 'agent' ? splitAttachments(raw.text) : { text: raw.text, files: [] };
  const item = split.files.length ? { ...raw, text: split.text } : raw;
  const files = projectId && split.files.length ? <AttachmentList projectId={projectId} files={split.files} /> : null;
  switch (item.kind) {
    case 'user': {
      const auto = item.from && item.from !== 'user';
      if (auto)
        return (
          <details className="msg-auto">
            <summary>
              <ChevronRight className="chev" />
              <span className="auto-from">{FROM_LABEL[item.from ?? 'system'] ?? item.from}</span>
              <span className="auto-line">{item.text.split('\n').find((l) => l.trim() && !l.startsWith('[SelfDrive')) ?? item.text.split('\n')[0]}</span>
              <span className="muted small">{timeOf(item.ts)}</span>
            </summary>
            <div className="msg-auto-body">
              <Markdown text={item.text} />
              {files}
            </div>
          </details>
        );
      return (
        <div className="msg user">
          <div className="bubble">
            <Markdown text={item.text} />
            {files}
          </div>
          <div className="meta">
            {timeOf(item.ts)}
            {item.status === 'pending' && (
              <span className="warn-text">
                <Clock /> {t('sırada — yönetici turunu bitirince iletilecek')}
              </span>
            )}
          </div>
        </div>
      );
    }
    case 'agent':
      return (
        <div className="msg agent">
          <Markdown text={item.text} />
          {files}
        </div>
      );
    case 'reasoning':
      return (
        <details className="step reasoning">
          <summary>
            <Brain />
            <span>{t('Düşünce')}</span>
            <ChevronDown className="chev" />
          </summary>
          <div className="step-body">
            <Markdown text={item.text} />
          </div>
        </details>
      );
    case 'command':
    case 'tool':
    case 'file': {
      const cut = item.status === 'interrupted';
      const bad = !cut && (item.status === 'error' || item.status?.startsWith('exit'));
      const running = item.status === 'running';
      const Icon = item.kind === 'command' ? SquareTerminal : item.kind === 'file' ? FilePen : Wrench;
      return (
        <details className={`step tool ${bad ? 'bad' : ''}`}>
          <summary>
            <Icon />
            <span className="step-title">{item.title ?? item.kind}</span>
            <span className={`step-badge ${running ? 'run' : cut ? 'cut' : bad ? 'bad' : 'ok'}`} title={cut ? t('Ajan bu çağrı bitmeden durdu (duraklatma, kapatma ya da çökme)') : undefined}>
              {running ? <Loader2 className="spin" /> : cut ? <CircleSlash /> : bad ? <CircleX /> : <CircleCheck />}
              {running ? t('çalışıyor') : cut ? t('kesildi') : bad ? (item.status === 'error' ? t('hata') : item.status) : t('tamam')}
            </span>
            <ChevronDown className="chev" />
          </summary>
          {item.text && <pre className="step-body">{item.text}</pre>}
        </details>
      );
    }
    case 'error':
      return (
        <div className="msg error">
          <TriangleAlert /> {item.text}
        </div>
      );
    default:
      return <div className="msg system">{item.text}</div>;
  }
}

/** Prompt box in the style of the AI SDK prompt input: auto-growing, at least three lines, send button inside. */
export function Composer({
  onSend,
  placeholder,
  disabled,
  hint,
  projectId,
}: {
  /** files: stored names of the attachments (POST /projects/:id/files), when projectId enables them. */
  onSend: (text: string, files: string[]) => Promise<unknown>;
  placeholder: string;
  disabled?: boolean;
  hint?: string;
  projectId?: string;
}) {
  const [text, setText] = useState('');
  const att = useAttachments(projectId);
  const picker = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const alert = useAlert();
  const ref = useRef<HTMLTextAreaElement>(null);
  // Sent messages of this box, newest last; ↑ / ↓ on an empty (or recalled) box walks through them.
  const history = useRef<string[]>([]);
  const pos = useRef<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);
  const send = async () => {
    const msg = text.trim();
    if ((!msg && !att.ready.length) || busy || att.uploading) return;
    setBusy(true);
    try {
      await onSend(msg, att.ready);
      if (msg) history.current = [...history.current.filter((h) => h !== msg), msg].slice(-30);
      pos.current = null;
      setText('');
      att.clear();
    } catch (e: any) {
      alert(t('Gönderilemedi'), e.message);
    } finally {
      setBusy(false);
      ref.current?.focus();
    }
  };
  const recall = (dir: -1 | 1) => {
    const h = history.current;
    if (!h.length) return false;
    const next = pos.current === null ? (dir === -1 ? h.length - 1 : null) : pos.current + dir;
    if (next === null || next < 0) return false;
    if (next >= h.length) {
      pos.current = null;
      setText('');
      return true;
    }
    pos.current = next;
    setText(h[next]);
    return true;
  };
  return (
    <div
      className={`composer ${dragging ? 'dropping' : ''}`}
      onDragOver={(e) => {
        if (!att.enabled || !e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        setDragging(false);
        if (!att.enabled || !e.dataTransfer.files.length) return;
        e.preventDefault();
        att.add(e.dataTransfer.files);
      }}
    >
      <PendingList items={att.items} remove={att.remove} />
      <div className={`prompt compact ${att.enabled ? 'with-attach' : ''}`} title={hint ?? undefined}>
        <textarea
          ref={ref}
          value={text}
          placeholder={placeholder}
          disabled={disabled}
          rows={2}
          onChange={(e) => {
            pos.current = null;
            setText(e.target.value);
          }}
          onPaste={(e) => {
            // a screenshot on the clipboard becomes an attachment
            if (att.enabled && e.clipboardData.files.length) {
              if (!e.clipboardData.getData('text')) e.preventDefault();
              att.add(e.clipboardData.files);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (!e.shiftKey || e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            } else if (e.key === 'Escape') {
              ref.current?.blur();
            } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && (text === '' || pos.current !== null)) {
              if (recall(e.key === 'ArrowUp' ? -1 : 1)) e.preventDefault();
            }
          }}
        />
        {att.enabled && (
          <>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files) att.add(e.target.files);
                e.target.value = '';
              }}
            />
            <button className="prompt-attach" disabled={busy} onClick={() => picker.current?.click()} title={t('Dosya ya da ekran görüntüsü ekle (yapıştır ya da sürükle de olur)')}>
              <Paperclip />
            </button>
          </>
        )}
        <button className="prompt-send" disabled={busy || att.uploading || (!text.trim() && !att.ready.length)} onClick={send} title={t('Gönder (Enter)')}>
          {busy ? <Loader2 className="spin" /> : <ArrowUp />}
        </button>
        <span className="prompt-hint">
          {hint ? `${hint} · ` : ''}
          {t('Enter gönder · Shift+Enter satır · ↑ önceki mesaj')}
        </span>
      </div>
    </div>
  );
}

export function ManagerChat({ project, items, status }: { project: Project; items: ChatItem[]; status: AgentStatus }) {
  return <ChatPanel project={project} role="manager" items={items} status={status} />;
}

/** Chat transcript + prompt box for any chat-view agent (manager, auditor). */
export function ChatPanel({ project, role, items, status }: { project: Project; role: Role; items: ChatItem[]; status: AgentStatus }) {
  const name = ROLE_NAME[role];
  return (
    <div className="chat">
      <ChatList items={items} projectId={project.id} />
      <Composer
        placeholder={WRITE_TO[role]}
        hint={status.state === 'working' ? t('{name} çalışıyor — mesajın çalışan tura eklenir', { name }) : undefined}
        projectId={project.id}
        onSend={(text, files) => api('POST', `/projects/${project.id}/agents/${role}/message`, { text, files })}
      />
    </div>
  );
}
