import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, CircleAlert, LoaderCircle, Square, TriangleAlert, X } from 'lucide-react';
import { CopyButton, Markdown } from './Markdown';
import { play, samples, type Sample } from './mock';
import { applyEvent, type SessionEvent, type Turn } from './session';
import { Approval, Choose } from './Approval';
import type { Summary } from './Tabs';
import type { AgentView, useAgent } from './agent';
import './chat.css';
import { useDraft } from './useDraft';

const toolIcons = { running: LoaderCircle, done: Check, failed: X, stopped: CircleAlert, unknown: CircleAlert };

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
    <div className="user-message">
      <div className="prompt">{turn.prompt}</div>
      <div className="prompt-meta">
        <CopyButton text={turn.prompt} label="Copy message" showLabel />
        <Timestamp at={turn.sentAt} />
      </div>
    </div>
    {turn.blocks.map((block, index) => {
      if (block.kind === 'text') {
        return <Markdown key={index} source={block.text} streaming={running && index === turn.blocks.length - 1} />;
      }
      if (block.kind === 'tool' && block.permission) {
        return <Approval key={`approval-${block.permission.key}`} request={block.permission} tool={block} />;
      }
      const thought = block.kind === 'thought';
      const status = thought ? null : block.status;
      const Icon = status ? toolIcons[status] : ChevronRight;
      return <details key={index} className="activity" data-tool-status={status}>
        <summary>
          <Icon size={15} className={thought ? 'disclosure' : status ?? ''} aria-hidden="true" />
          {thought ? 'Thinking' : <>
            <span className="tool-title" title={status ?? undefined}>{block.title}</span>
            <span className="tool-status">{status}</span>
            <Elapsed startedAt={block.startedAt} endedAt={block.endedAt} />
            <ChevronDown className="tool-toggle" size={15} aria-hidden="true" />
          </>}
        </summary>
        {!thought && block.decision && <p className="decision">Permission · {block.decision}</p>}
        <pre>{thought ? block.text : [block.input, block.detail, block.output].filter(Boolean).join('\n\n') || 'No details available.'}</pre>
      </details>;
    })}
    {turn.notice && <p className="stop-note" role="status">{turn.notice}</p>}
    {turn.status === 'stopped' && <p className="stop-note" role="status">Stopped by you</p>}
    {turn.status === 'interrupted' && <p className="stop-note" role="alert">Connection lost. Partial reply preserved.</p>}
    <div className="result">
      {running && <span className={waiting ? 'waiting' : undefined}>{stopping ? 'Stopping…' : waiting ? 'Waiting for permission…' : 'Generating…'}</span>}
      {reply && <CopyButton text={reply} label="Copy reply as Markdown" showLabel />}
      {turn.finishedAt !== undefined && <Timestamp at={turn.finishedAt} />}
    </div>
  </article>;
});

function History({ turns, live, pending }: { turns: Turn[]; live: AgentView | null; pending: string }) {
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
    observer.observe(viewport.current!);
    observer.observe(content.current!);
    return () => observer.disconnect();
  }, []);
  return <div className="history">
    <div className="viewport" ref={viewport} onScroll={event => {
      const view = event.currentTarget;
      following.current = view.scrollHeight - view.clientHeight - view.scrollTop < 12;
      setAway(!following.current);
    }}>
      <div className="column transcript" ref={content}>
        {live && <>
          {live.text && <Markdown source={live.text} streaming={false} />}
          {live.permissionCancelled && <p className="stop-note">Permission request cancelled outside an active turn.</p>}
          {!turns.length && !live.text && !live.error && <div className="empty" role="status">
            <h2>{live.status === 'Ready' ? 'Session connected' : live.status}</h2>
            <p>{live.status === 'Ready' ? 'Send a message to start the conversation.' : 'You can write a draft while you wait.'}</p>
          </div>}
        </>}
        {!live && turns.length === 0 && <div className="empty">
          <h2>Simulated session</h2>
          <p>Send any message to play the selected sample. No files are read or commands run.</p>
        </div>}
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

export function Chat({ directory, agent, connection, report }: {
  directory: string;
  connection: ReturnType<typeof useAgent>;
  agent: string;
  report: (summary: Summary) => void;
}) {
  const [mockTurns, setTurns] = useState<Turn[]>([]);
  const live = connection.view;
  const turns = live?.turns ?? mockTurns;
  const [sample, setSample] = useState<Sample>('Project review');
  const { draft, field, clear } = useDraft();
  const playback = useRef<ReturnType<typeof play> | null>(null);
  const busy = turns.at(-1)?.status === 'running';
  const folder = directory.split(/[\\/]/).filter(Boolean).at(-1) ?? directory;

  const pending = live?.status === 'Stopping…' ? '' : permissionKeys(turns.at(-1));
  const title = live?.title || turns[0]?.prompt.trim().split(/\r?\n/)[0] || folder;
  const failed = live?.status === 'Disconnected' || ['interrupted', 'failed'].includes(turns.at(-1)?.status ?? '');
  const status = pending ? 'Permission required' : failed ? 'Error' : busy ? 'Working'
    : live && live.status !== 'Ready' ? 'Connecting' : 'Idle';
  const conversation = !!turns.length || !!live?.text;
  const hasDraft = !!draft;
  useLayoutEffect(() => report({ title, status, conversation, draft: hasDraft }), [title, status, conversation, hasDraft, report]);
  useEffect(() => () => playback.current?.stop(), []);

  function send() {
    if (playback.current || !draft.trim()) return;
    if (live) {
      if (connection.prompt(draft)) {
        clear();
        field.current?.focus();
      }
      return;
    }
    if (!import.meta.env.DEV) return;
    const index = turns.length;
    setTurns([...turns, { prompt: draft, blocks: [], status: 'running', sentAt: performance.now() }]);
    clear();
    field.current?.focus();
    playback.current = play(sample, event => {
      if (event.kind === 'finish') playback.current = null;
      receive(index, event);
    });
  }

  function receive(index: number, event: SessionEvent) {
    const now = performance.now();
    setTurns(previous => {
      const next = previous.slice();
      next[index] = applyEvent(previous[index], event, now);
      return next;
    });
  }

  function stop() {
    if (live) {
      connection.stop();
      field.current?.focus();
      return;
    }
    if (!playback.current) return;
    playback.current.stop();
    playback.current = null;
    receive(turns.length - 1, { kind: 'finish', result: 'stopped' });
    field.current?.focus();
  }

  return <div className="chat">
    <header>
      <strong title={directory}>{folder}</strong>
      <span>{live ? agent : 'Simulated'}</span>
      <span className={`session-status${pending ? ' waiting' : ''}`}>{pending ? 'Waiting for permission' : live?.status ?? 'Mock'}</span>
    </header>
    <Choose.Provider value={live ? live.status === 'Working…' ? connection.choose : null : async (key, option) => playback.current?.choose(key, option)}>
      <History turns={turns} live={live} pending={pending} />
    </Choose.Provider>
    <div className="column composer">
      <textarea ref={field} rows={2} autoFocus placeholder="Message…" aria-label="Message"
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || isImeKey(event.nativeEvent)) return;
          event.preventDefault();
          if (!event.repeat && !busy) send();
        }} />
      <div className="composer-bar">
        {live || !import.meta.env.DEV ? <span /> : <label>Sample
          <select value={sample} disabled={busy} onChange={event => setSample(event.target.value as Sample)}>
            {samples.map(name => <option key={name}>{name}</option>)}
          </select>
        </label>}
        <button className="submit" title={busy ? 'Stop (Esc)' : 'Send (Enter)'} aria-label={busy ? 'Stop' : 'Send'}
          disabled={busy ? !!live && live.status !== 'Working…' : !draft.trim() || (!!live && live.status !== 'Ready')} onClick={busy ? stop : send}>
          {busy ? <Square size={13} fill="currentColor" /> : <ArrowUp size={17} />}
        </button>
      </div>
    </div>
  </div>;
}
