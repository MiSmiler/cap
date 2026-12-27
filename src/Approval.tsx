import { createContext, useContext, useState } from 'react';
import { Check, ChevronRight, TriangleAlert, X } from 'lucide-react';
import type { Permission, Tool } from './session';
import { ToolCallDetails } from './ToolCallDetails';
import './approval.css';

export const Choose = createContext<((key: number, option: string) => Promise<void>) | null>(null);

function scope({ name, kind }: Permission['options'][number]) {
  if (kind === 'allow_always' && !/\balways\b/i.test(name)) return 'Always allow';
  if (kind === 'reject_always' && !/\balways\b/i.test(name)) return 'Always reject';
  if (kind === 'allow_once' && !/\bonce\b/i.test(name)) return 'This request only';
}

export function Approval({ tool, request }: { tool: Tool; request: Permission }) {
  const choose = useContext(Choose);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);
  async function select(option: string) {
    if (!choose || sending) return;
    setSending(true);
    setError(false);
    try { await choose(request.key, option); }
    catch { setError(true); setSending(false); }
  }
  return <section className="approval" aria-label={`Permission required: ${tool.title}`}>
    <div className="approval-heading" role="status">
      <span className="permission-label"><TriangleAlert size={15} aria-hidden="true" />Permission required</span>
      <span className="permission-title">{tool.title}</span>
    </div>
    <div className="approval-body">
      <ToolCallDetails tool={tool} />
      <div className="approval-options">
        {request.options.map(item => {
          const hint = scope(item);
          const Icon = item.kind.startsWith('allow_') ? Check : item.kind.startsWith('reject_') ? X : ChevronRight;
          return <button key={item.optionId} data-kind={item.kind} disabled={!choose || sending} onClick={() => select(item.optionId)}>
            <Icon size={15} aria-hidden="true" />
            <span>{item.name}{hint && <small>{hint}</small>}</span>
          </button>;
        })}
      </div>
      {error && <p className="stop-note" role="alert">Could not submit this choice. Check the session status.</p>}
    </div>
  </section>;
}
