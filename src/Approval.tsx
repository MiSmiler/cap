import { createContext, useContext, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import type { Permission, Tool } from './session';
import './approval.css';

export const Choose = createContext<((key: number, option: string) => Promise<void>) | null>(null);

// Only collapse known presentation metadata. Other fields may change what is authorized.
function commandPreview(input: string) {
  if (!input.trimStart().startsWith('{')) return;
  try {
    const args = JSON.parse(input);
    if (typeof args.CommandLine === 'string' && args.CommandLine.trim() &&
        Object.keys(args).every(key => ['CommandLine', 'WaitMsBeforeAsync', 'toolSummary'].includes(key))) {
      return args.CommandLine as string;
    }
  } catch { /* Keep non-JSON input verbatim. */ }
}

function scope({ name, kind }: Permission['options'][number]) {
  if (kind === 'allow_always' && !/\balways\b/i.test(name)) return 'Always allow';
  if (kind === 'reject_always' && !/\balways\b/i.test(name)) return 'Always reject';
  if (kind === 'allow_once' && !/\bonce\b/i.test(name)) return 'This request only';
}

export function Approval({ tool, request }: { tool: Tool; request: Permission }) {
  const choose = useContext(Choose);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);
  const command = tool.input && commandPreview(tool.input);
  const preview = command || tool.input;
  async function select(option: string) {
    if (!choose || sending) return;
    setSending(true);
    setError(false);
    try { await choose(request.key, option); }
    catch { setError(true); setSending(false); }
  }
  return <section className="approval" aria-label={`Permission required: ${tool.title}`}>
    <div className="approval-heading" role="status"><TriangleAlert size={16} aria-hidden="true" />Permission required</div>
    <div className="approval-body">
      <strong>{tool.title}</strong>
      {preview && <pre>{preview}</pre>}
      {tool.detail && tool.detail !== preview && <pre>{tool.detail}</pre>}
      {command && <details><summary>Details</summary><pre>{tool.input}</pre></details>}
      <div className="approval-options">
        {request.options.map(item => {
          const hint = scope(item);
          return <button key={item.optionId} disabled={!choose || sending} onClick={() => select(item.optionId)}>
            {item.name}{hint && <small>{hint}</small>}
          </button>;
        })}
      </div>
      {error && <p className="stop-note" role="alert">Could not submit this choice. Check the session status.</p>}
    </div>
  </section>;
}
