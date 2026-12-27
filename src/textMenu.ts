import { selectedMarkdown } from './markdownSelection';
import './textMenu.css';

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

// Preserve native editing and undo in inputs. Unlike keyboard edits, these WebView2
// commands omit beforeinput, which the Composer needs to snapshot its draft.
function edit(field: Field, text?: string) {
  if (document.activeElement !== field || field.readOnly || field.matches(':disabled')) return;
  const cut = text === undefined;
  const before = new InputEvent('beforeinput', { bubbles: true, cancelable: true,
    inputType: cut ? 'deleteByCut' : 'insertFromPaste', data: text });
  if (!field.dispatchEvent(before)) return;
  if (!document.execCommand(cut ? 'cut' : 'insertText', false, text)) throw new Error('Edit failed');
}

async function paste(field: Field) {
  const { value, selectionStart, selectionEnd } = field;
  const text = await navigator.clipboard.readText();
  if (!text || field.value !== value || field.selectionStart !== selectionStart || field.selectionEnd !== selectionEnd) return;
  edit(field, text);
}

type Action = { label: string; key: string; disabled?: boolean; run: () => void | Promise<void> };
function actions(event: MouseEvent): Action[] {
  const field = event.target;
  const copy = (text: string): Action => ({ label: 'Copy', key: 'C', disabled: !text, run: () => navigator.clipboard.writeText(text) });
  if (isField(field)) {
    if (field.matches(':disabled')) return [];
    const selected = field.value.slice(field.selectionStart!, field.selectionEnd!);
    return [
      { label: 'Cut', key: 'X', disabled: field.readOnly || !selected, run: () => edit(field) },
      copy(selected),
      { label: 'Paste', key: 'V', disabled: field.readOnly, run: () => paste(field) },
      { label: 'Select All', key: 'A', disabled: !field.value, run: () => field.select() },
    ];
  }
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return [];
  const range = selection.getRangeAt(0);
  if (![...range.getClientRects()].some(rect => event.clientX >= rect.left && event.clientX <= rect.right &&
      event.clientY >= rect.top && event.clientY <= rect.bottom)) return [];
  return [copy(selectedMarkdown(range) ?? selection.toString())];
}

function open(event: MouseEvent) {
  event.preventDefault();
  const items = actions(event);
  if (!items.length) return;
  const host = event.target instanceof Element ? event.target.closest('dialog') ?? document.body : document.body;
  const menu = document.createElement('div');
  menu.className = 'flyout text-menu';
  menu.setAttribute('role', 'menu');
  const origin = document.activeElement;
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  function close() {
    controller.abort();
    const restore = menu.contains(document.activeElement);
    menu.remove();
    if (restore && origin instanceof HTMLElement) origin.focus({ preventScroll: true });
  }
  menu.onmousedown = e => e.preventDefault();
  for (const item of items) {
    const button = document.createElement('button');
    button.type = 'button';
    button.tabIndex = -1;
    button.setAttribute('role', 'menuitem');
    button.disabled = !!item.disabled;
    const hint = document.createElement('span');
    hint.textContent = `Ctrl+${item.key}`;
    button.append(item.label, hint);
    button.onclick = async () => {
      close();
      try { await item.run(); } catch {
        const notice = document.createElement('div');
        notice.className = 'notice';
        notice.setAttribute('role', 'alert');
        notice.textContent = `${item.label} failed`;
        host.append(notice);
        setTimeout(() => notice.remove(), 1800);
      }
    };
    menu.append(button);
  }
  host.append(menu);
  const { clientX: x, clientY: y } = event;
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 4))}px`;
  menu.style.top = `${Math.max(4, y + menu.offsetHeight + 4 > innerHeight ? y - menu.offsetHeight : y)}px`;
  window.addEventListener('keydown', e => {
    if (!['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(e.key)) {
      if (!['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) close();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') return close();
    const buttons = [...menu.querySelectorAll<HTMLButtonElement>('button:enabled')];
    const index = buttons.findIndex(button => button === document.activeElement);
    if (e.key === 'Enter') return (buttons[index] ?? menu.querySelector<HTMLButtonElement>('button:enabled:hover'))?.click();
    const next = e.key === 'ArrowDown' ? index + 1 : index < 0 ? buttons.length - 1 : index - 1;
    buttons[(next + buttons.length) % buttons.length]?.focus();
  }, options);
  window.addEventListener('pointerdown', e => { if (!menu.contains(e.target as Node) || e.button !== 0) close(); }, options);
  window.addEventListener('blur', close, { signal: controller.signal });
  window.addEventListener('scroll', close, options);
  window.addEventListener('resize', close, options);
  window.addEventListener('contextmenu', close, options);
}

export function installTextMenu() {
  document.addEventListener('contextmenu', open);
  document.addEventListener('copy', copySelection);
}
