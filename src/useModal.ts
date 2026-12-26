import { useLayoutEffect, useRef } from 'react';

export function useModal() {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    // Close before React removes the dialog so the browser restores focus.
    return () => element.close();
  }, []);
  return dialog;
}
