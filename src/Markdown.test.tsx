import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { Markdown } from './Markdown';

function render(source: string, streaming = false) {
  return renderToStaticMarkup(<Markdown source={source} streaming={streaming} />);
}

test('local references link to an inline path rather than navigating to a file', () => {
  const html = render('[main.rs](<D:/Demo project/src/main.rs#L42>) and [Rust](https://www.rust-lang.org/)');
  expect(html).toContain('title="D:/Demo project/src/main.rs#L42"');
  expect(html).toContain('href="#');
  expect(html).not.toContain('Copy path');
  expect(html).not.toContain('href="D:');
  expect(html).toContain('href="https://www.rust-lang.org/"');
  expect(html.match(/href=/g)).toHaveLength(2);
});

test('raw HTML, remote images and unsafe URLs cannot create active elements', () => {
  const html = render('![alt](https://example.org/track) [link](javascript:alert) <script>x</script>');
  expect(html).not.toMatch(/<img|<script|href=|src=/);
});

test('an unfinished fence remains readable and code is escaped before highlighting', () => {
  const html = render('```rust\nlet literal = "<img src=x>";', true);
  expect(html).toContain('hljs-keyword');
  expect(html).toContain('&lt;img');
  expect(html).not.toContain('<img');
});
