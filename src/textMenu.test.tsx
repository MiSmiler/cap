// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { Markdown } from './Markdown';
import { installTextMenu } from './textMenu';

installTextMenu();
afterEach(() => {
  window.getSelection()!.removeAllRanges();
  cleanup();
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

test('keyboard copy preserves complete Markdown inside a partial selection', () => {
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
  select(anchor);
  expect(copy()).toBe(link);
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
