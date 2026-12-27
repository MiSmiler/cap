import type { Tool } from './session';
import './tool-entry.css';

// Only collapse a known input shape when the preview covers the operation.
function preview(input: string, detail?: string) {
  if (!input.trimStart().startsWith('{')) return;
  try {
    const args = JSON.parse(input);
    const keys = Object.keys(args);
    if (typeof args.CommandLine === 'string' && args.CommandLine.trim() &&
        keys.every(key => ['CommandLine', 'WaitMsBeforeAsync', 'toolSummary'].includes(key))) {
      return { label: 'Command', text: args.CommandLine as string };
    }
    if (keys.length === 2 && typeof args.Path === 'string' && args.Path.trim() && !/[\r\n]/.test(args.Path) &&
        typeof args.Content === 'string' && detail === `${args.Path}\n${args.Content}` &&
        (input === JSON.stringify(args, null, 2) || input === JSON.stringify(args))) {
      return { label: 'File', path: args.Path as string, text: args.Content as string };
    }
  } catch { /* Keep malformed inputs visible. */ }
}

export function ToolCallDetails({ tool }: { tool: Tool }) {
  const { input, detail, output, decision } = tool;
  const parsed = input ? preview(input, detail) : undefined;
  if (!input && !detail && !output && !decision) return tool.permission ? null : <p className="decision">No details available.</p>;
  return <div className="tool-details">
    {decision && <div className="decision">Permission · {decision}</div>}
    {input && <div className="tool-part">
      <div className="part-label">{parsed?.label ?? 'Input'}</div>
      {parsed?.path && <div className="tool-path">{parsed.path}</div>}
      <pre>{parsed?.text ?? input}</pre>
      {parsed && <details><summary>Raw Input</summary><pre>{input}</pre></details>}
    </div>}
    {detail && !parsed?.path && detail !== (parsed?.text ?? input) && <div className="tool-part">
      <div className="part-label">Content</div><pre>{detail}</pre>
    </div>}
    {output && <div className="tool-part"><div className="part-label">Output</div><pre>{output}</pre></div>}
  </div>;
}
