// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { Markdown } from './Markdown';
import { useDraft } from './useDraft';
import { installTextMenu } from './textMenu';

installTextMenu();
afterEach(() => {
  fireEvent.blur(window);
  window.getSelection()!.removeAllRanges();
  cleanup();
  Reflect.deleteProperty(document, 'execCommand');
  Reflect.deleteProperty(navigator, 'clipboard');
  vi.restoreAllMocks();
});

function select(element: Element, start?: number, end?: number) {
  const range = document.createRange();
  range.selectNodeContents(element);
  if (start !== undefined) range.setStart(element.firstChild!, start);
  if (end !== undefined) range.setEnd(element.firstChild!, end);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  return range;
}

function copy() {
  const setData = vi.fn();
  fireEvent.copy(document, { clipboardData: { setData } });
  return setData.mock.calls[0]?.[1];
}

test('keyboard and menu copy preserve complete Markdown inside a partial selection', () => {
  const link = '[docs](https://example.org/)';
  const { container } = render(<Markdown source={`Use **Rust** and ${link}.`} streaming={false} />);
  const bold = container.querySelector('strong')!;
  select(bold, 1, 3);
  expect(copy()).toBe('us');
  const range = select(bold);
  expect(copy()).toBe('**Rust**');
  const anchor = container.querySelector('a')!;
  range.setEndAfter(anchor);
  expect(copy()).toBe(`**Rust** and ${link}`);
  const selected = select(anchor);
  expect(copy()).toBe(link);
  selected.getClientRects = () => [new DOMRect(10, 10, 50, 20)] as unknown as DOMRectList;
  const writeText = vi.fn();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  fireEvent.contextMenu(anchor, { clientX: 80, clientY: 12 });
  expect(screen.queryByRole('menu')).toBeNull();
  fireEvent.contextMenu(anchor, { clientX: 15, clientY: 12 });
  fireEvent.click(screen.getByRole('menuitem', { name: /Copy/ }));
  expect(writeText).toHaveBeenCalledWith(link);
});

test('list markers and code fences survive, but partial highlighted code stays literal', () => {
  const list = '- Windows\n- macOS';
  const code = '```rust\nlet value = 42;\n```';
  const { container } = render(<Markdown source={`${list}\n\n${code}`} streaming={false} />);
  select(container.querySelector('.markdown')!);
  expect(copy()).toBe(`${list}\n\n${code}`);
  select(container.querySelector('ul')!);
  expect(copy()).toBe(list);
  select(container.querySelector('code')!);
  expect(copy()).toBe(code);
  select(container.querySelector('.hljs-keyword')!);
  expect(copy()).toBe('let');
});

test('skipped raw HTML never returns in a selection', () => {
  const { container } = render(<Markdown source={'Start <!-- hidden --> **end**'} streaming={false} />);
  select(container.querySelector('p')!);
  expect(copy()).toBe('Start  **end**');
});

test('menu cut snapshots the current draft even when the browser only fires input', () => {
  function Draft() {
    const { field } = useDraft();
    return <textarea ref={field} />;
  }
  render(<Draft />);
  const field = screen.getByRole('textbox') as HTMLTextAreaElement;
  field.focus();
  field.value = 'testin';
  field.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText' }));
  fireEvent.input(field, { target: { value: 'testing' }, inputType: 'insertText' });
  field.select();
  Object.defineProperty(document, 'execCommand', { configurable: true, value: () => {
    fireEvent.input(field, { target: { value: '' }, inputType: 'deleteByCut' });
    return true;
  } });
  fireEvent.contextMenu(field);
  fireEvent.click(screen.getByRole('menuitem', { name: /Cut/ }));
  expect(field.value).toBe('');
  fireEvent.keyDown(field, { ctrlKey: true, key: 'z' });
  expect(field.value).toBe('testing');
  expect([field.selectionStart, field.selectionEnd]).toEqual([0, 7]);
});

test('dialog menu skips disabled items, restores focus and leaves ordinary input copy native', () => {
  render(<dialog open><input defaultValue="draft" /></dialog>);
  const field = screen.getByRole('textbox') as HTMLInputElement;
  field.focus();
  field.setSelectionRange(2, 2);
  expect(fireEvent.contextMenu(field)).toBe(false);
  const menu = screen.getByRole('menu');
  expect(menu.closest('dialog')).not.toBeNull();
  fireEvent.keyDown(field, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: /Paste/ }));
  fireEvent.keyDown(menu, { key: 'ArrowDown' });
  fireEvent.keyDown(menu, { key: 'Enter' });
  expect(document.activeElement).toBe(field);
  expect([field.selectionStart, field.selectionEnd]).toEqual([0, 5]);
  expect(screen.queryByRole('menu')).toBeNull();
  expect(copy()).toBeUndefined();
  expect(fireEvent.contextMenu(document.body)).toBe(false);
  expect(screen.queryByRole('menu')).toBeNull();
});
