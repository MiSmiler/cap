import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export function Flyout({ label, trigger, children, disabled, className = '' }: {
  label: string; trigger: ReactNode; children: (close: () => void) => ReactNode;
  disabled?: boolean; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  function close() {
    setOpen(false);
    button.current?.focus();
  }
  useLayoutEffect(() => {
    if (!open) return;
    if (disabled) { setOpen(false); return; }
    const node = panel.current!;
    const anchor = button.current!;
    function position() {
      const rect = anchor.getBoundingClientRect();
      if (!rect.width) { setOpen(false); return; }
      node.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - node.offsetWidth - 8))}px`;
      const bottom = window.innerHeight - rect.top + 6;
      node.style.bottom = `${Math.max(8, Math.min(bottom, window.innerHeight - node.offsetHeight - 8))}px`;
    }
    position();
    node.querySelector<HTMLElement>('[aria-checked=true], select, [data-initial]')?.focus();
    const observer = new ResizeObserver(position);
    observer.observe(anchor);
    observer.observe(node);
    function outside(event: Event) {
      const target = event.target as Node;
      if (!anchor.contains(target) && !node.contains(target)) setOpen(false);
    }
    window.addEventListener('resize', position);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open, disabled]);
  return <>
    <button ref={button} className={`flyout-trigger ${className}`} aria-label={label} title={label}
      aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}>{trigger}</button>
    {open && <div ref={panel} className="flyout" onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); close(); }
    }}>{children(close)}</div>}
  </>;
}
