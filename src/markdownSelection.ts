// Keep source out of the DOM. Positions come from the same parse as the rendered text.
export const markdownSources = new WeakMap<Element, string>();

type SyntaxNode = {
  type: string;
  properties?: Record<string, unknown>;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: SyntaxNode[];
};

export function markSourceRanges() {
  function visit(node: SyntaxNode): boolean {
    // Never reintroduce raw HTML discarded by the renderer through a parent slice.
    let safe = node.type !== 'raw';
    for (const child of node.children ?? []) if (!visit(child)) safe = false;
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (safe && node.properties && start !== undefined && end !== undefined) {
      node.properties['data-md'] = `${start}:${end}`;
    }
    return safe;
  }
  return (tree: SyntaxNode) => { visit(tree); };
}

// Promote complete elements to their original Markdown, never partial text nodes.
// Ignore the code toolbar when determining whether the entire code was selected.
export function selectedMarkdown(range: Range): string | undefined {
  const common = range.commonAncestorContainer;
  const parent = common instanceof Element ? common : common.parentElement;
  const root = parent?.closest('.markdown') ?? parent;
  if (!root || (!markdownSources.has(root) && ![...root.querySelectorAll('.markdown')].some(el => range.intersectsNode(el)))) return;

  function read(node: Node, source?: string): { text: string; full: boolean } {
    if (node instanceof Text) {
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : node.length;
      return { text: node.data.slice(start, end), full: start === 0 && end === node.length };
    }
    if (!(node instanceof HTMLElement)) return { text: '', full: true };
    source = markdownSources.get(node) ?? source;
    let full = true;
    let text = '';
    for (const child of node.childNodes) {
      if (child instanceof HTMLElement && child.matches('[hidden], .code-heading, .message-footer, details:not([open]) > :not(summary)')) continue;
      if (!range.intersectsNode(child)) {
        if (child.textContent?.trim()) full = false;
        continue;
      }
      const part = read(child, source);
      full &&= part.full;
      if (part.text && text && child instanceof HTMLElement) {
        if (markdownSources.has(node) && !text.endsWith('\n\n')) text += text.endsWith('\n') ? '\n' : '\n\n';
        else if (child.matches('div,p,pre,li,details') && !text.endsWith('\n')) text += '\n';
      }
      text += part.text;
    }
    if (text && full && source && node.dataset.md) {
      const [start, end] = node.dataset.md.split(':').map(Number);
      text = source.slice(start, end);
    }
    return { text: node.tagName === 'BR' ? '\n' : text, full };
  }
  return read(root).text || undefined;
}
