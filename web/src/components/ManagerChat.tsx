import { useEffect, useRef, useState } from 'react';
import { ROLE_LABEL_TR, type AgentStatus, type ChatItem, type Project, type Role } from '../../../server/types.ts';
import { api } from '../api.ts';
import { Markdown, timeOf } from './bits.tsx';
import { useAlert } from './ui.tsx';
import {
  ArrowUp,
  Brain,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleX,
  Clock,
  FilePen,
  Loader2,
  SquareTerminal,
  TriangleAlert,
  Wrench,
} from 'lucide-react';

const FROM_LABEL: Record<string, string> = {
  user: 'Sen',
  system: 'SelfDrive',
  heartbeat: 'Heartbeat',
  developer: 'Yazılımcı',
  trigger: 'Tetikleyici',
  manager: 'Yönetici',
};

export function ChatList({ items }: { items: ChatItem[] }) {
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
      {items.length === 0 && <div className="muted center">Henüz mesaj yok.</div>}
      {items.map((it) => (
        <ChatRow key={it.id} item={it} />
      ))}
    </div>
  );
}

function ChatRow({ item }: { item: ChatItem }) {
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
            </div>
          </details>
        );
      return (
        <div className="msg user">
          <div className="bubble">
            <Markdown text={item.text} />
          </div>
          <div className="meta">
            {timeOf(item.ts)}
            {item.status === 'pending' && (
              <span className="warn-text">
                <Clock /> sırada — yönetici turunu bitirince iletilecek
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
        </div>
      );
    case 'reasoning':
      return (
        <details className="step reasoning">
          <summary>
            <Brain />
            <span>Düşünce</span>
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
      const bad = item.status === 'error' || item.status?.startsWith('exit');
      const running = item.status === 'running';
      const Icon = item.kind === 'command' ? SquareTerminal : item.kind === 'file' ? FilePen : Wrench;
      return (
        <details className={`step tool ${bad ? 'bad' : ''}`}>
          <summary>
            <Icon />
            <span className="step-title">{item.title ?? item.kind}</span>
            <span className={`step-badge ${running ? 'run' : bad ? 'bad' : 'ok'}`}>
              {running ? <Loader2 className="spin" /> : bad ? <CircleX /> : <CircleCheck />}
              {running ? 'çalışıyor' : bad ? (item.status === 'error' ? 'hata' : item.status) : 'tamam'}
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
}: {
  onSend: (t: string) => Promise<unknown>;
  placeholder: string;
  disabled?: boolean;
  hint?: string;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const alert = useAlert();
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 260)}px`;
  }, [text]);
  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      await onSend(t);
      setText('');
    } catch (e: any) {
      alert('Gönderilemedi', e.message);
    } finally {
      setBusy(false);
      ref.current?.focus();
    }
  };
  return (
    <div className="composer">
      <div className="prompt">
        <textarea
          ref={ref}
          value={text}
          placeholder={placeholder}
          disabled={disabled}
          rows={3}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <div className="prompt-toolbar">
          <span className="prompt-hint">{hint ?? 'Enter gönderir · Shift+Enter yeni satır'}</span>
          <button className="prompt-send" disabled={busy || !text.trim()} onClick={send} title="Gönder (Enter)">
            {busy ? <Loader2 className="spin" /> : <ArrowUp />}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ManagerChat({ project, items, status }: { project: Project; items: ChatItem[]; status: AgentStatus }) {
  return <ChatPanel project={project} role="manager" items={items} status={status} />;
}

/** Chat transcript + prompt box for any chat-view agent (manager, auditor). */
export function ChatPanel({ project, role, items, status }: { project: Project; role: Role; items: ChatItem[]; status: AgentStatus }) {
  const name = ROLE_LABEL_TR[role];
  return (
    <div className="chat">
      <ChatList items={items} />
      <Composer
        placeholder={`${name}e yaz…`.replace('ie yaz', 'iye yaz')}
        hint={status.state === 'working' ? `${name} çalışıyor — mesajın çalışan tura eklenir` : undefined}
        onSend={(text) => api('POST', `/projects/${project.id}/agents/${role}/message`, { text })}
      />
    </div>
  );
}
