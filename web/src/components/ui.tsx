import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import * as Tooltip from '@radix-ui/react-tooltip';
import { TriangleAlert, Info } from 'lucide-react';
import { t } from '../i18n.tsx';

/*
 * shadcn-style building blocks on the same Radix primitives shadcn uses, styled with our own CSS
 * (the app does not use Tailwind).
 */

// ---------------- confirm / alert dialogs ----------------

export interface ConfirmOptions {
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red action button and warning icon. */
  destructive?: boolean;
  /** Only an OK button (an alert, not a question). */
  alertOnly?: boolean;
}

type Ask = (o: ConfirmOptions) => Promise<boolean>;
const ConfirmCtx = createContext<Ask>(async () => false);

/** `const confirm = useConfirm(); if (!(await confirm({ title: '…' }))) return;` */
export const useConfirm = () => useContext(ConfirmCtx);

/** Error / info message in the same dialog style: `const alert = useAlert(); alert('…')`. */
export function useAlert() {
  const ask = useConfirm();
  return useCallback((title: string, description?: ReactNode) => void ask({ title, description, alertOnly: true }), [ask]);
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((v: boolean) => void) | null>(null);

  const ask = useCallback<Ask>(
    (o) =>
      new Promise<boolean>((resolve) => {
        resolver.current?.(false);
        resolver.current = resolve;
        setOpts(o);
      }),
    [],
  );

  const close = (value: boolean) => {
    resolver.current?.(value);
    resolver.current = null;
    setOpts(null);
  };

  return (
    <ConfirmCtx.Provider value={ask}>
      {children}
      <AlertDialog.Root open={!!opts} onOpenChange={(o) => !o && close(false)}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="ad-overlay" />
          <AlertDialog.Content className="ad-content">
            {opts && (
              <>
                <div className="ad-head">
                  {opts.destructive ? <TriangleAlert className="ad-icon danger" /> : <Info className="ad-icon" />}
                  <AlertDialog.Title className="ad-title">{opts.title}</AlertDialog.Title>
                </div>
                {opts.description && <AlertDialog.Description className="ad-desc">{opts.description}</AlertDialog.Description>}
                <div className="ad-actions">
                  {!opts.alertOnly && (
                    <AlertDialog.Cancel asChild>
                      <button className="ad-btn">{opts.cancelLabel ?? t('Vazgeç')}</button>
                    </AlertDialog.Cancel>
                  )}
                  <AlertDialog.Action asChild>
                    <button className={`ad-btn ${opts.destructive ? 'destructive' : 'primary'}`} onClick={() => close(true)} autoFocus={!opts.destructive}>
                      {opts.confirmLabel ?? (opts.alertOnly ? t('Tamam') : t('Onayla'))}
                    </button>
                  </AlertDialog.Action>
                </div>
              </>
            )}
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </ConfirmCtx.Provider>
  );
}

// ---------------- tooltip ----------------

export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <Tooltip.Provider delayDuration={250} skipDelayDuration={150}>
      {children}
    </Tooltip.Provider>
  );
}

/** Wraps one interactive element; shows `label` (and an optional shortcut/hint line) on hover and focus. */
export function Tip({ label, hint, side = 'bottom', children }: { label: ReactNode; hint?: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right'; children: ReactNode }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="tip" side={side} sideOffset={6} collisionPadding={8}>
          <div>{label}</div>
          {hint && <div className="tip-hint">{hint}</div>}
          <Tooltip.Arrow className="tip-arrow" />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
