import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

let lastTrigger: HTMLElement | null = null;
export function rememberDialogTrigger(target: EventTarget | null) {
  if (target instanceof HTMLElement && !target.closest('dialog') && target.matches('button,input,select,textarea,a,[tabindex]')) lastTrigger = target;
}

/** Native modality makes the background inert and contains keyboard focus. */
export default function ModalDialog({ children, labelId, descriptionId, onClose, busy = false, alert = false, wide = false }: {
  children: ReactNode; labelId: string; descriptionId?: string; onClose: () => void; busy?: boolean; alert?: boolean; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const dialog = ref.current!;
    const active = document.activeElement as HTMLElement | null;
    const previous = active && active !== document.body ? active : lastTrigger;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.showModal();
    return () => {
      dialog.close();
      document.body.style.overflow = overflow;
      if (previous?.isConnected && !previous.matches(':disabled')) previous.focus({ preventScroll: true });
      else {
        const heading = document.querySelector<HTMLElement>('.app-main h1');
        heading?.setAttribute('tabindex', '-1');
        heading?.focus({ preventScroll: true });
      }
    };
  }, []);
  return createPortal(<dialog ref={ref} className={`app-dialog${wide ? ' is-wide' : ''}`}
    role={alert ? 'alertdialog' : 'dialog'} aria-modal="true" aria-labelledby={labelId} aria-describedby={descriptionId}
    onKeyDown={event => {
      if (event.key !== 'Tab') return;
      const nodes = [...event.currentTarget.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]')]
        .filter(el => el.tabIndex >= 0 && !el.hasAttribute('disabled') && el.getClientRects().length > 0);
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (!first) { event.preventDefault(); event.currentTarget.focus(); return; }
      if ((event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
        event.preventDefault(); (event.shiftKey ? last : first).focus();
      }
    }}
    onCancel={event => { event.preventDefault(); if (!busy) close.current(); }}
    onClick={event => { if (event.target === event.currentTarget && !busy) {
      const box = event.currentTarget.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close.current();
    } }}>
    {children}
  </dialog>, document.body);
}
