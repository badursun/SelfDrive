/** Small pixel-style icons drawn as SVG (32x32 grid, crisp edges). */

export function FolderIcon({ open = false }: { open?: boolean }) {
  return (
    <svg viewBox="0 0 32 32" className="r98-svg" aria-hidden="true">
      <path d="M2 7h10l3 3h15v17H2z" fill="#c8a000" stroke="#000" />
      <path d={open ? 'M2 27l5-12h24l-5 12z' : 'M2 12h28v15H2z'} fill="#ffe680" stroke="#000" />
    </svg>
  );
}

export function AgentIcon({ role, state }: { role: string; state: string }) {
  const screen = state === 'working' ? '#00a800' : state === 'error' ? '#c00000' : state === 'stopped' ? '#404040' : '#0050c8';
  const letter = role === 'manager' ? 'Y' : role === 'developer' ? 'D' : 'A';
  return (
    <svg viewBox="0 0 32 32" className="r98-svg" aria-hidden="true">
      <rect x="3" y="3" width="26" height="19" fill="#c0c0c0" stroke="#000" />
      <rect x="6" y="6" width="20" height="13" fill={screen} stroke="#808080" />
      <text x="16" y="16.5" textAnchor="middle" fontSize="10" fontFamily="monospace" fontWeight="bold" fill="#fff">
        {letter}
      </text>
      <rect x="12" y="22" width="8" height="3" fill="#808080" stroke="#000" />
      <rect x="6" y="25" width="20" height="4" fill="#c0c0c0" stroke="#000" />
    </svg>
  );
}

export function BoardIcon() {
  return (
    <svg viewBox="0 0 32 32" className="r98-svg" aria-hidden="true">
      <rect x="3" y="4" width="26" height="24" fill="#fff" stroke="#000" />
      <rect x="3" y="4" width="26" height="4" fill="#000080" />
      <rect x="6" y="11" width="5" height="4" fill="#ffe680" stroke="#000" />
      <rect x="6" y="17" width="5" height="4" fill="#ffe680" stroke="#000" />
      <rect x="14" y="11" width="5" height="4" fill="#a0d0ff" stroke="#000" />
      <rect x="22" y="11" width="5" height="4" fill="#a0f0a0" stroke="#000" />
      <rect x="22" y="17" width="5" height="4" fill="#a0f0a0" stroke="#000" />
    </svg>
  );
}

export function ComputerIcon() {
  return (
    <svg viewBox="0 0 32 32" className="r98-svg" aria-hidden="true">
      <rect x="4" y="3" width="24" height="18" fill="#c0c0c0" stroke="#000" />
      <rect x="7" y="6" width="18" height="12" fill="#008080" stroke="#808080" />
      <rect x="2" y="23" width="28" height="6" fill="#c0c0c0" stroke="#000" />
      <rect x="20" y="25" width="6" height="2" fill="#00a800" />
    </svg>
  );
}

export function AmpIcon() {
  return (
    <svg viewBox="0 0 32 32" className="r98-svg" aria-hidden="true">
      <rect x="2" y="7" width="28" height="18" rx="1" fill="#2a2a3a" stroke="#000" />
      <rect x="4" y="9" width="13" height="7" fill="#000" />
      <path d="M5 15v-2M7 15v-4M9 15v-3M11 15v-5M13 15v-2M15 15v-4" stroke="#2bdc3c" />
      <circle cx="24" cy="16" r="5" fill="#555" stroke="#000" />
      <circle cx="24" cy="16" r="2" fill="#ffb020" />
      <rect x="4" y="19" width="13" height="2" fill="#ffb020" />
    </svg>
  );
}

export function DesktopIcon() {
  return (
    <svg viewBox="0 0 32 32" className="r98-svg" aria-hidden="true">
      <rect x="3" y="5" width="26" height="20" fill="#008080" stroke="#000" />
      <rect x="3" y="5" width="26" height="4" fill="#000080" />
      <rect x="6" y="12" width="5" height="4" fill="#ffe680" stroke="#000" />
      <rect x="6" y="18" width="5" height="4" fill="#c0c0c0" stroke="#000" />
      <rect x="2" y="25" width="28" height="3" fill="#c0c0c0" stroke="#000" />
    </svg>
  );
}
