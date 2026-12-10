import { NARROW } from '../narrow.ts';
import { useEffect, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import type { AgentStatus, ChatItem, Project } from '../../../server/types.ts';
import { api, onMessage, wsSend } from '../api.ts';
import { ChatList, Composer } from './ManagerChat.tsx';
import { t } from '../i18n.tsx';

export function DevTerminal({ project, status, chat }: { project: Project; status: AgentStatus; chat: ChatItem[] }) {
  // Adapters without a terminal mode run the developer as chat; show the transcript instead.
  const isChat = status.transport !== 'pty' && status.transport !== '-';
  return (
    <div className="devpane">
      {isChat ? <ChatList items={chat} projectId={project.id} /> : <Xterm projectId={project.id} running={status.state !== 'stopped'} />}
      <Composer
        placeholder={t('Yazılımcıya SelfDrive üzerinden yaz…')}
        hint={t('Meşgulse sıraya alınır · terminale doğrudan da yazabilirsin')}
        projectId={project.id}
        onSend={(text, files) => api('POST', `/projects/${project.id}/agents/developer/message`, { text, files })}
      />
    </div>
  );
}

function Xterm({ projectId, running }: { projectId: string; running: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const refit = useRef<() => void>(() => {});

  useEffect(() => {
    const term = new Terminal({
      fontFamily: '"JetBrains Mono", "SF Mono", Menlo, monospace',
      // narrower text on a phone so the CLI's lines wrap less
      fontSize: window.matchMedia(NARROW).matches ? 10.5 : 12.5,
      cursorBlink: true,
      scrollback: 20000,
      allowProposedApi: true,
      theme: { background: '#141414', foreground: '#cccccc', cursor: '#aeafad', selectionBackground: '#264f78' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current!);
    const doFit = () => {
      try {
        fit.fit();
        wsSend({ type: 'pty-resize', projectId, role: 'developer', cols: term.cols, rows: term.rows });
      } catch {}
    };
    refit.current = doFit;
    const ro = new ResizeObserver(() => doFit());
    ro.observe(host.current!);
    doFit();

    const off = onMessage((m) => {
      if (m.type !== 'pty' && m.type !== 'pty-reset') return;
      if (m.projectId !== projectId || m.role !== 'developer') return;
      if (m.type === 'pty') term.write(m.data);
      else if (m.type === 'pty-reset') {
        term.reset();
        term.write(m.data);
      }
    });
    const input = term.onData((data) => wsSend({ type: 'pty-input', projectId, role: 'developer', data }));
    wsSend({ type: 'pty-attach', projectId, role: 'developer' });

    return () => {
      off();
      input.dispose();
      ro.disconnect();
      term.dispose();
    };
  }, [projectId]);

  // Re-attach when the agent (re)starts so the screen is in sync.
  useEffect(() => {
    if (!running) return;
    refit.current();
    wsSend({ type: 'pty-attach', projectId, role: 'developer' });
  }, [running, projectId]);

  return (
    <div className="term-wrap">
      <div className="term" ref={host} />
      {!running && <div className="term-overlay">{t('Yazılımcı kapalı — üstten “Başlat”a bas.')}</div>}
    </div>
  );
}
