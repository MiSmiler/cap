import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Brain, Check, ChevronRight, CircleAlert, LoaderCircle, Square, TriangleAlert, X } from 'lucide-react';
import { CopyButton, Markdown } from './Markdown';
import { preference, selected, type ModelDefault } from './config';
import { StatusBar } from './StatusBar';
import type { Turn } from './session';
import { Approval, Choose } from './Approval';
import { ToolCallDetails } from './ToolCallDetails';
import type { PageSummary } from './Tabs';
import type { AgentView, useAgent } from './agent';
import './chat-page.css';
import { useDraft } from './useDraft';

function StoppedIcon({ size, className }: { size: number; className: string }) {
  return <svg width={size} height={size} className={className} viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="7" fill="currentColor" />
    <rect x="3" y="7" width="10" height="2" rx="0.5" fill="var(--canvas)" />
  </svg>;
}

function UnknownIcon({ size, className }: { size: number; className: string }) {
  return <svg width={size} height={size} className={className} viewBox="0 0 24 24" aria-hidden="true"
    fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
    <path d="M6.5 7a5.5 5 0 1 1 9 4c-2 1.5-3.5 2-3.5 4M12 20h.01" />
  </svg>;
}

const toolIcons = { running: LoaderCircle, done: Check, failed: X, stopped: StoppedIcon, unknown: UnknownIcon };

function Elapsed({ startedAt, endedAt }: { startedAt: number; endedAt?: number }) {
  const [now, setNow] = useState(startedAt);
  useEffect(() => {
    if (endedAt !== undefined) return;
    const timer = setInterval(() => setNow(performance.now()), 250);
    return () => clearInterval(timer);
  }, [endedAt]);
  const seconds = ((endedAt ?? now) - startedAt) / 1000;
  return <span className="elapsed">{seconds < 1 ? seconds.toFixed(1) : Math.floor(seconds)}s</span>;
}

const messageTime = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function Timestamp({ at }: { at: number }) {
  const date = new Date(performance.timeOrigin + at);
  return <time dateTime={date.toISOString()} title={date.toLocaleString()}>{messageTime.format(date)}</time>;
}

function permissionKeys(turn?: Turn) {
  return turn?.blocks.flatMap(block => block.kind === 'tool' && block.permission ? [block.permission.key] : []).join(',') ?? '';
}

const Exchange = memo(function Exchange({ turn, stopping }: { turn: Turn; stopping: boolean }) {
  const running = turn.status === 'running';
  const waiting = !stopping && !!permissionKeys(turn);
  const reply = running ? '' : turn.blocks.flatMap(block => block.kind === 'text' ? [block.text] : []).join('\n\n');
  return <article>
    {turn.prompt && <div className="user-message">
      <div className="prompt">{turn.prompt}</div>
      <div className="message-footer user-message-footer">
        <CopyButton text={turn.prompt} label="Copy message" showLabel />
        {turn.sentAt !== undefined && <Timestamp at={turn.sentAt} />}
      </div>
    </div>}
    {turn.blocks.map((block, index) => {
      if (block.kind === 'text') {
        return <Markdown key={index} source={block.text} streaming={running && index === turn.blocks.length - 1} />;
      }
      if (block.kind === 'tool' && block.permission) {
        return <Approval key={`approval-${block.permission.key}`} request={block.permission} tool={block} />;
      }
      const thought = block.kind === 'thought';
      const status = thought ? undefined : block.status;
      const Icon = status ? toolIcons[status] : Brain;
      return <details key={index} className="activity" data-tool-status={status}>
        <summary>
          <Icon size={15} className={status ?? ''} aria-hidden="true" />
          <span className="activity-title" title={status}>{thought ? 'Thinking' : block.title}</span>
          {status && <span className="tool-status">{status}</span>}
          {!thought && turn.sentAt !== undefined && <Elapsed startedAt={block.startedAt} endedAt={block.endedAt} />}
          <ChevronRight className="disclosure" size={15} aria-hidden="true" />
        </summary>
        {thought ? <pre>{block.text}</pre> : <ToolCallDetails tool={block} />}
      </details>;
    })}
    {turn.notice && <p className="stop-note" role="status">{turn.notice}</p>}
    {turn.status === 'stopped' && <p className="stop-note" role="status">Stopped by you</p>}
    {turn.status === 'interrupted' && <p className="stop-note" role="alert">Connection lost. Partial reply preserved.</p>}
    {!waiting && <div className="message-footer agent-message-footer">
      {running && <span>{stopping ? 'Stopping…' : 'Generating…'}</span>}
      {reply && <CopyButton text={reply} label="Copy reply as Markdown" showLabel />}
      {turn.finishedAt !== undefined && <Timestamp at={turn.finishedAt} />}
    </div>}
  </article>;
});

function ConversationArea({ turns, live, pending }: { turns: Turn[]; live: AgentView | null; pending: string }) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [away, setAway] = useState(false);
  const [target, setTarget] = useState<{ card: Element; above: boolean } | null>(null);
  useLayoutEffect(() => {
    setTarget(null);
    if (!pending) return;
    const root = viewport.current!;
    const cards = Array.from(root.querySelectorAll('.approval'));
    const visible = new Set<Element>();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      const card = cards.find(item => !visible.has(item));
      setTarget(card ? { card, above: card.getBoundingClientRect().bottom <= root.getBoundingClientRect().top } : null);
    }, { root });
    cards.forEach(card => observer.observe(card));
    return () => observer.disconnect();
  }, [pending]);
  function toBottom() {
    following.current = true;
    setAway(false);
    const view = viewport.current!;
    view.scrollTop = view.scrollHeight;
  }
  useLayoutEffect(toBottom, [turns.length]);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => {
      if (following.current) toBottom();
    });
    const view = viewport.current!;
    function syncFollowing() {
      following.current = view.scrollHeight - view.clientHeight - view.scrollTop < 12;
      setAway(!following.current);
    }
    observer.observe(view);
    observer.observe(content.current!);
    view.addEventListener('scroll', syncFollowing);
    view.addEventListener('toggle', syncFollowing, true);
    return () => {
      observer.disconnect();
      view.removeEventListener('scroll', syncFollowing);
      view.removeEventListener('toggle', syncFollowing, true);
    };
  }, []);
  return <div className="conversation-area">
    <div className="conversation-viewport" ref={viewport} onClickCapture={event => {
      // Pause before native disclosure changes layout, even if ResizeObserver runs before toggle.
      if (event.target instanceof Element && event.target.closest('summary')) following.current = false;
    }}>
      <div className="column conversation-transcript" ref={content}>
        {live && <>
          {live.text && <Markdown source={live.text} streaming={false} />}
          {live.permissionCancelled && <p className="stop-note">Permission request cancelled outside an active turn.</p>}
        </>}
        {turns.map((turn, index) => <Exchange key={index} turn={turn} stopping={live?.status === 'Stopping…' && index === turns.length - 1} />)}
        {live?.error && turns.at(-1)?.status !== 'interrupted' && <p className="stop-note" role="alert">{live.error}</p>}
      </div>
    </div>
    {target && <button className={`approval-jump${target.above ? ' above' : ''}`}
      onClick={() => target.card.scrollIntoView({ block: 'center' })}>
      <TriangleAlert size={15} />Permission required{target.above ? <ArrowUp size={15} /> : <ArrowDown size={15} />}
    </button>}
    {away && (!target || target.above) && <button className="jump" aria-label="Back to bottom" onClick={toBottom}><ArrowDown size={16} /></button>}
  </div>;
}

function isImeKey(event: KeyboardEvent) {
  return event.isComposing || event.keyCode === 229;
}

export function ChatPage({ directory, agent, connection, report, openSettings, retry, saveDefault }: {
  saveDefault(value: ModelDefault): Promise<void>;
  retry: () => void;
  openSettings: () => void;
  directory: string;
  connection: ReturnType<typeof useAgent>;
  agent: string;
  report: (summary: PageSummary) => void;
}) {
  const chat = useRef<HTMLDivElement>(null);
  const live = connection.view!;
  const [notice, setNotice] = useState<{ saved: string } | { error: string }>();
  const configError = live.configError ?? (notice && 'error' in notice ? notice.error : undefined);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), 3000);
    return () => clearTimeout(timer);
  }, [notice]);
  async function remember() {
    if (!live.config) return;
    connection.dismissError();
    try {
      await saveDefault(preference(live.config));
      const { model, effort } = live.config;
      setNotice({ saved: effort ? `${selected(model)} · ${selected(effort)}` : selected(model) });
    } catch { setNotice({ error: 'Could not save the default configuration.' }); }
  }
  const turns = live.turns;
  const { draft, field, clear } = useDraft();
  const busy = turns.at(-1)?.status === 'running';
  const folder = directory.split(/[\\/]/).filter(Boolean).at(-1) ?? directory;

  const pending = live?.status === 'Stopping…' ? '' : permissionKeys(turns.at(-1));
  const title = live?.title || turns[0]?.prompt.trim().split(/\r?\n/)[0] || folder;
  const failed = live?.status === 'Disconnected' || ['interrupted', 'failed'].includes(turns.at(-1)?.status ?? '');
  const status = pending ? 'Permission required' : failed ? 'Error' : busy ? 'Working'
    : live && live.status !== 'Ready' ? 'Connecting' : 'Idle';
  const conversation = !!turns.length || !!live?.text;
  const hasDraft = !!draft;
  const sessionId = live?.sessionId;
  useLayoutEffect(() => report({ title, status, conversation, draft: hasDraft, sessionId }),
    [title, status, conversation, hasDraft, sessionId, report]);

  function send() {
    if (connection.prompt(draft)) {
      clear();
      field.current?.focus();
    }
  }

  function stop() {
    connection.stop();
    field.current?.focus();
  }

  function goToApproval() {
    chat.current?.querySelector('.approval')?.scrollIntoView({ block: 'center' });
  }

  return <div className="chat-page" data-empty={!conversation} ref={chat}>
    <Choose.Provider value={live.status === 'Working…' ? connection.choose : null}>
      {conversation ? <ConversationArea turns={turns} live={live} pending={pending} />
        : live?.error && <div className="column startup-failure">
          <p className="start-error" role="alert">{live.error}</p>
          {!sessionId && <button onClick={() => { retry(); field.current?.focus(); }}>Retry</button>}
        </div>}
    </Choose.Provider>
    {(configError || notice) && <div className="config-notice" role={configError ? 'alert' : 'status'}>
      {configError ? <CircleAlert size={17} /> : <Check size={17} strokeWidth={3} />}
      <span>{configError || (notice && 'saved' in notice && <><strong>Default saved</strong> {notice.saved}</>)}</span>
      <button className="icon" aria-label="Dismiss" onClick={() => { setNotice(undefined); connection.dismissError(); }}><X size={14} /></button>
    </div>}
    <div className="column composer" onClick={event => {
      if (event.target === event.currentTarget) field.current?.focus();
    }}>
      <textarea ref={field} rows={1} autoFocus placeholder="Message…" aria-label="Message"
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || isImeKey(event.nativeEvent)) return;
          event.preventDefault();
          if (!event.repeat && !busy) send();
        }} />
      <button className="submit" title={busy ? 'Stop (Esc)' : 'Send (Enter)'} aria-label={busy ? 'Stop' : 'Send'}
        disabled={busy ? live.status !== 'Working…' : !draft.trim() || live.status !== 'Ready' || live.configuring} onClick={busy ? stop : send}>
        {busy ? <Square size={13} fill="currentColor" /> : <ArrowUp size={17} />}
      </button>
    </div>
    <StatusBar settings={openSettings} session={{
      directory, folder, agent,
      state: live.status,
      models: live.config && { config: live.config, conversation, configure: connection.configure, saveDefault: remember,
        disabled: live.status !== 'Ready', configuring: live.configuring },
      approval: pending ? goToApproval : undefined,
      mock: connection.controls && { ...connection.controls, reset: retry },
    }} />
  </div>;
}
