import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { Approval } from './Approval';

function render(input: string) {
  return renderToStaticMarkup(<Approval tool={{ kind: 'tool', id: 'a', title: 'Run command', status: 'running', input }}
    request={{ key: 1, options: [
      { optionId: 'deny', name: 'Reject', kind: 'reject_once' },
      { optionId: 'single', name: 'Allow once', kind: 'allow_once' },
      { optionId: 'persist', name: 'Remember', kind: 'allow_always' },
    ] }} />);
}

test('shows the command first and retains its raw metadata for inspection', () => {
  const html = render(JSON.stringify({ CommandLine: 'echo DEMO', WaitMsBeforeAsync: 5000 }));
  expect(html).toContain('<pre>echo DEMO</pre><details>');
  expect(html).toContain('WaitMsBeforeAsync');
});

test('never hides unknown command arguments or malformed input', () => {
  const html = render(JSON.stringify({ CommandLine: 'echo DEMO', cwd: 'another directory' }));
  expect(html).not.toContain('<details>');
  expect(html).toContain('another directory');
  expect(render('{invalid')).toContain('<pre>{invalid</pre>');
});

test('keeps agent order, avoids duplicate labels and makes persistent scope explicit', () => {
  const html = render('echo DEMO');
  expect(html.indexOf('Reject')).toBeLessThan(html.indexOf('Allow once'));
  expect(html.match(/allow once/gi)).toHaveLength(1);
  expect(html).toContain('Remember<small>Always allow</small>');
});
