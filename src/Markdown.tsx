import { memo, useEffect, useId, useState, type ReactNode } from 'react';
import { markdownSources, markSourceRanges } from './markdownSelection';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remend from 'remend';
import hljs from 'highlight.js/lib/core';
import rust from 'highlight.js/lib/languages/rust';
import typescript from 'highlight.js/lib/languages/typescript';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import bash from 'highlight.js/lib/languages/bash';
import { openUrl } from '@tauri-apps/plugin-opener';
import { Check, Copy, AlertCircle } from 'lucide-react';

for (const [name, language] of Object.entries({ rust, typescript, javascript, json, bash })) {
  hljs.registerLanguage(name, language);
}

export function CopyButton({ text, label, showLabel = false }: { text: string; label: string; showLabel?: boolean }) {
  const [status, setStatus] = useState<'Copied' | 'Copy failed' | null>(null);
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(null), 1600);
    return () => clearTimeout(timer);
  }, [status]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('Copied');
    } catch {
      setStatus('Copy failed');
    }
  }
  const Icon = status === 'Copied' ? Check : status ? AlertCircle : Copy;
  return <button className={showLabel ? 'copy-action' : 'icon'} onClick={copy} title={status ?? label} aria-label={status ?? label}>
    <Icon size={13} />{showLabel && (status ?? 'Copy')}
  </button>;
}

function Link({ href, children, 'data-md': span }: { href?: string; children?: ReactNode; 'data-md'?: string }) {
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const pathId = useId();
  if (!href) return <>{children}</>;
  if (!/^https?:\/\//i.test(href)) {
    let path = href;
    try { path = decodeURI(href); } catch { /* Preserve malformed paths verbatim. */ }
    return <>
      <a data-md={span} href={`#${pathId}`} title={path} aria-controls={pathId} aria-expanded={expanded}
        onClick={event => { event.preventDefault(); setExpanded(!expanded); }}
        onAuxClick={event => event.preventDefault()}>{children}</a>
      <span id={pathId} hidden={!expanded} className="file-path"> {path}</span>
    </>;
  }
  return <><a data-md={span} href={href} onClick={event => {
    event.preventDefault();
    openUrl(href).catch(() => setFailed(true));
  }} onAuxClick={event => event.preventDefault()}>{children}</a>
    {failed && <span role="alert"> Could not open link.</span>}
  </>;
}

const components: Components = {
  a: Link,
  img: ({ alt }) => <>{alt}</>,
  table: ({ children, node: _, ...props }) => <div className="table-scroll"><table {...props}>{children}</table></div>,
  pre: ({ node, children }) => {
    const code = node?.children[0];
    if (code?.type !== 'element' || code.tagName !== 'code') return <pre>{children}</pre>;
    const content = code.children[0];
    const source = content?.type === 'text' ? content.value.replace(/\n$/, '') : '';
    const language = String(code.properties.className ?? '').replace(/^language-/, '');
    const highlighted = language && hljs.getLanguage(language)
      ? hljs.highlight(source, { language, ignoreIllegals: true }).value : null;
    return <div className="code-block" data-md={node?.properties['data-md']}>
      <div className="code-heading">{language || 'Text'}<CopyButton text={source} label="Copy code" /></div>
      <pre>{highlighted === null ? <code>{source}</code>
        : <code dangerouslySetInnerHTML={{ __html: highlighted }} />}</pre>
    </div>;
  },
};

const plugins = [remarkGfm];

export const Markdown = memo(function Markdown({ source, streaming }: { source: string; streaming: boolean }) {
  const display = streaming ? remend(source, { linkMode: 'text-only', pendingInlineMarkers: true }) : source;
  return <div className="markdown" ref={element => { if (element) markdownSources.set(element, display); }}>
    <ReactMarkdown skipHtml remarkPlugins={plugins} rehypePlugins={[markSourceRanges]} components={components}
      urlTransform={(url, key) => key === 'href' && /^(?:https?:\/\/|[a-z]:[\\/]|file:|\.{0,2}\/)/i.test(url) ? url : ''}>
      {display}
    </ReactMarkdown>
  </div>;
});
