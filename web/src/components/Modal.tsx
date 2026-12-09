import { createContext, useContext, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { t } from '../i18n.tsx';

/**
 * The one modal of SelfDrive. Every dialog window uses it, so a change here changes all of them.
 *
 *   header  icon · title · subtitle (the context: project, machine, role) · close
 *   body    the only part that scrolls
 *   footer  footerStart (status text, a destructive action) on the left, footer (Cancel, the main action) on the right
 *
 * Sizes: sm 440 (confirmations, short forms), md 640 (forms), lg 960 (lists, settings), xl 1200 (editors, viewers).
 * `fill` gives the window a fixed height so a split layout inside can scroll its columns on its own; `flush` drops
 * the body padding for such layouts. Phones get the full screen.
 *
 * It never closes on a click outside (nothing typed is lost to a stray click): only the close button, the caller's
 * own buttons, and Esc (unless `escape={false}`, for windows that hold a terminal, where Esc belongs to the program).
 * Cmd/Ctrl+Enter runs `onSubmit` when given.
 *
 * A component deep inside the body that owns its own buttons puts them in the footer with <ModalFooter>.
 */
export type ModalSize = 'sm' | 'md' | 'lg' | 'xl';

export interface ModalProps {
  title: ReactNode;
  /** One muted line under the title: where this is (project · machine), or what it is about. */
  subtitle?: ReactNode;
  /** A lucide icon element, e.g. `<ListTodo />`. */
  icon?: ReactNode;
  size?: ModalSize;
  /** `warn`: something waits for the user (amber); `danger`: a destructive question (red). */
  tone?: 'default' | 'warn' | 'danger';
  onClose: () => void;
  /** Right side of the footer: Cancel, then the main action (last). */
  footer?: ReactNode;
  /** Left side of the footer: a destructive action, or a status / hint line. */
  footerStart?: ReactNode;
  /** Fixed height (min(88vh, 920px)), for bodies whose columns scroll by themselves. */
  fill?: boolean;
  /** No body padding (split layouts that draw their own edges). */
  flush?: boolean;
  /** Esc closes the window (default). Off where the body holds a terminal. */
  escape?: boolean;
  /** Cmd/Ctrl+Enter anywhere in the window. */
  onSubmit?: () => void;
  /** Put the focus in the first field on open (default). Off for windows that are mostly read. */
  focusField?: boolean;
  /** Extra class on the body, for the content's own layout. */
  bodyClass?: string;
  children: ReactNode;
}

type Slots = { start: HTMLElement | null; end: HTMLElement | null };
const FooterSlots = createContext<Slots | null>(null);

/** Puts buttons into the footer of the enclosing Modal from anywhere in its body: `children` right, `start` left. */
export function ModalFooter({ children, start }: { children?: ReactNode; start?: ReactNode }) {
  const slots = useContext(FooterSlots);
  if (!slots) return null;
  return (
    <>
      {start && slots.start ? createPortal(start, slots.start) : null}
      {children && slots.end ? createPortal(children, slots.end) : null}
    </>
  );
}

export function Modal({ title, subtitle, icon, size = 'md', tone = 'default', onClose, footer, footerStart, fill, flush, escape = true, focusField = true, onSubmit, bodyClass, children }: ModalProps) {
  const [start, setStart] = useState<HTMLElement | null>(null);
  const [end, setEnd] = useState<HTMLElement | null>(null);
  const onKeyDown = onSubmit
    ? (e: KeyboardEvent) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
          e.preventDefault();
          onSubmit();
        }
      }
    : undefined;
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        {/* a click on the backdrop keeps the focus where it was (in the field being typed into) */}
        <Dialog.Overlay className="dlg-overlay" onMouseDown={(e) => e.preventDefault()} />
        <Dialog.Content
          className={`dlg dlg-${size}${tone !== 'default' ? ` dlg-${tone}` : ''}${fill ? ' dlg-fill' : ''}`}
          // a click outside never closes it: what was typed would be gone
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={escape ? undefined : (e) => e.preventDefault()}
          // focus the first field (or a field marked autoFocus), else the window itself: never the close button
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            const root = e.currentTarget as HTMLElement;
            // a field with React's autoFocus already has focus (React does not write the attribute)
            const active = document.activeElement;
            if (active instanceof HTMLElement && root.contains(active) && active !== root && !active.classList.contains('dlg-x')) return;
            const field = !focusField ? null : root.querySelector<HTMLElement>(
              '[autofocus], .dlg-body input:not([type=checkbox]):not([type=radio]):not([disabled]), .dlg-body textarea:not([disabled]), .dlg-body select:not([disabled])',
            );
            (field ?? root).focus({ preventScroll: true });
          }}
          onKeyDown={onKeyDown}
          {...(subtitle ? {} : { 'aria-describedby': undefined })}
        >
          <header className="dlg-head">
            {icon && <span className="dlg-icon">{icon}</span>}
            <div className="dlg-titles">
              <Dialog.Title className="dlg-title">{title}</Dialog.Title>
              {subtitle && <Dialog.Description className="dlg-sub">{subtitle}</Dialog.Description>}
            </div>
            <Dialog.Close asChild>
              <button className="ghost icon dlg-x" aria-label={t('Kapat')} title={t('Kapat')}>
                <X />
              </button>
            </Dialog.Close>
          </header>
          <FooterSlots.Provider value={{ start, end }}>
            <div className={`dlg-body${flush ? ' flush' : ''}${bodyClass ? ` ${bodyClass}` : ''}`}>{children}</div>
          </FooterSlots.Provider>
          {/* always there for <ModalFooter>; CSS hides it while both sides are empty */}
          <footer className="dlg-foot">
            <div className="dlg-foot-start" ref={setStart}>
              {footerStart}
            </div>
            <div className="dlg-foot-end" ref={setEnd}>
              {footer}
            </div>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
