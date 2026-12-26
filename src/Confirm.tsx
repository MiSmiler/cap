import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { useModal } from './useModal';

export function Confirm({ title, action, cancel, confirm, children }: {
  title: string; action: string; cancel(): void; confirm(): void; children: ReactNode;
}) {
  const dialog = useModal();
  return <dialog className="closing" ref={dialog} aria-label={title} onCancel={cancel}
    onClick={event => { if (event.target === event.currentTarget) cancel(); }}>
    <section>
      <header className="dialog-title"><h2>{title}</h2>
        <button className="icon" title="Dismiss" aria-label="Dismiss" onClick={cancel}><X size={16} /></button>
      </header>
      {children}
      <div><button onClick={confirm}>{action}</button></div>
    </section>
  </dialog>;
}
