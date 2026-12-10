import { useEffect, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import type { Role } from '../../../server/types.ts';
import { onMessage, wsSend } from '../api.ts';

/**
 * A terminal-mode agent seen from the retro desktop: the live PTY screen, read-only, in an old console look.
 * It never resizes the PTY (the app's own terminal owns its size): it draws at the PTY's size and scales to fit.
 * Typing goes through the message box under it, like the rest of the retro mode.
 */
export function RetroTerm({ projectId, role }: { projectId: string; role: Role }) {
  const box = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const term = new Terminal({
      fontFamily: '"Lucida Console", "Courier New", monospace',
      fontSize: 12,
      cols: 120,
      rows: 34,
      cursorBlink: false,
      disableStdin: true,
      scrollback: 5000,
      allowProposedApi: true,
      theme: { background: '#000000', foreground: '#c0c0c0', cursor: '#c0c0c0', selectionBackground: '#000080' },
    });
    term.open(host.current!);
    const scale = () => {
      const b = box.current;
      const el = host.current?.querySelector('.xterm-screen') as HTMLElement | null;
      if (!b || !el || !b.clientWidth || !el.offsetWidth) return;
      const s = Math.min(b.clientWidth / el.offsetWidth, b.clientHeight / el.offsetHeight);
      host.current!.style.transform = `scale(${Math.min(s, 1.6)})`;
    };
    const ro = new ResizeObserver(scale);
    ro.observe(box.current!);
    const off = onMessage((m) => {
      if ((m.type !== 'pty' && m.type !== 'pty-reset') || m.projectId !== projectId || m.role !== role) return;
      if (m.type === 'pty') return term.write(m.data);
      term.reset();
      if (m.cols && m.rows && (m.cols !== term.cols || m.rows !== term.rows)) term.resize(m.cols, m.rows);
      term.write(m.data, () => requestAnimationFrame(scale));
    });
    wsSend({ type: 'pty-attach', projectId, role });
    return () => {
      off();
      ro.disconnect();
      term.dispose();
    };
  }, [projectId, role]);
  return (
    <div className="r98-term" ref={box}>
      <div className="r98-term-inner" ref={host} />
    </div>
  );
}
