import { selectedMarkdown } from './markdownSelection';

type Field = HTMLInputElement | HTMLTextAreaElement;
function isField(target: EventTarget | null): target is Field {
  return target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.type === 'text');
}

function copySelection(event: ClipboardEvent) {
  const selection = window.getSelection();
  if (!event.clipboardData || isField(document.activeElement) || !selection || selection.isCollapsed) return;
  const text = selectedMarkdown(selection.getRangeAt(0));
  if (!text) return;
  event.preventDefault();
  event.clipboardData.setData('text/plain', text);
}

export function installTextMenu() {
  document.addEventListener('copy', copySelection);
}
