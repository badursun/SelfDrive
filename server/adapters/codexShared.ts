import type { PermissionOption } from '../types.ts';

/** Labels are the Turkish source text: `permLabel()` translates them for the interface language. */
export const CODEX_PERMISSIONS: PermissionOption[] = [
  { id: 'read-only', label: 'Yalnızca okuma (sor)' },
  { id: 'auto', label: 'Çalışma alanına yaz, gerekince sor' },
  { id: 'full-auto', label: 'Çalışma alanına yaz, hiç sorma' },
  { id: 'bypass', label: 'Onayları ve korumalı alanı atla', dangerous: true },
];

export function codexPermission(id: string): { approval: 'untrusted' | 'on-request' | 'never'; sandbox: 'read-only' | 'workspace-write' | 'danger-full-access' } {
  switch (id) {
    case 'read-only':
      return { approval: 'on-request', sandbox: 'read-only' };
    case 'full-auto':
      return { approval: 'never', sandbox: 'workspace-write' };
    case 'bypass':
      return { approval: 'never', sandbox: 'danger-full-access' };
    default:
      return { approval: 'on-request', sandbox: 'workspace-write' };
  }
}

/** TOML value for `codex -c key=value`. JSON strings and arrays are valid TOML. */
export const toml = (v: unknown) => JSON.stringify(v);
