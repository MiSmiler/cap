import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, CircleAlert, LoaderCircle, Square, X } from 'lucide-react';
import { CopyButton, Markdown } from './Markdown';
import { play, samples, type Sample } from './mock';
import { applyEvent, type SessionEvent, type Turn } from './session';
import { SettingsButton } from './Settings';
import type { AgentView } from './agent';
import './chat.css';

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

const Exchange = memo(function Exchange({ turn }: { turn: Turn }) {
  const running = turn.status === 'running';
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
        <pre>{thought ? block.text : block.detail ?? 'Waiting for details…'}</pre>
      </details>;
    })}
    {turn.status === 'stopped' && <p className="stop-note" role="status">Stopped by you</p>}
    {turn.status === 'interrupted' && <p className="stop-note" role="alert">Connection lost. Partial reply preserved.</p>}
    <div className="result">
      {running && <span>Generating…</span>}
      {reply && <CopyButton text={reply} label="Copy reply as Markdown" showLabel />}
      {turn.finishedAt !== undefined && <Timestamp at={turn.finishedAt} />}
    </div>
  </article>;
});

function History({ turns, live }: { turns: Turn[]; live: AgentView | null }) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [away, setAway] = useState(false);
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
          {live.permissionCancelled && <p className="stop-note">Permission request cancelled. Approvals are not yet supported.</p>}
          {live.error && <p className="stop-note" role="alert">{live.error}</p>}
          {!live.text && !live.error && <div className="empty" role="status">
            <h2>{live.status === 'Ready' ? 'Session connected' : live.status}</h2>
            <p>{live.status === 'Ready' ? 'Connection preview only. Sending messages is not enabled yet.' : 'You can write a draft while you wait.'}</p>
          </div>}
        </>}
        {!live && turns.length === 0 && <div className="empty">
          <h2>Simulated session</h2>
          <p>Send any message to play the selected sample. No files are read or commands run.</p>
        </div>}
        {turns.map((turn, index) => <Exchange key={index} turn={turn} />)}
      </div>
    </div>
    {away && <button className="jump" aria-label="Back to bottom" onClick={toBottom}><ArrowDown size={16} /></button>}
  </div>;
}

function isImeKey(event: KeyboardEvent) {
  return event.isComposing || event.keyCode === 229;
}

export function Chat({ directory, agent, live, onEnd, onSettings }: {
  directory: string;
  live: AgentView | null;
  agent: string;
  onEnd: () => void;
  onSettings: () => void;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [sample, setSample] = useState<Sample>(samples[0]);
  const [draft, setDraft] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const confirm = useRef<HTMLDialogElement>(null);
  const playback = useRef<(() => void) | null>(null);
  const busy = turns.at(-1)?.status === 'running';
  const folder = directory.split(/[\\/]/).filter(Boolean).at(-1) ?? directory;

  useEffect(() => () => playback.current?.(), []);

  function send() {
    if (live || playback.current || !draft.trim()) return;
    const index = turns.length;
    setTurns([...turns, { prompt: draft, blocks: [], status: 'running', sentAt: performance.now() }]);
    setDraft('');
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
    if (!playback.current) return;
    playback.current();
    playback.current = null;
    receive(turns.length - 1, { kind: 'finish', result: 'stopped' });
    field.current?.focus();
  }

  return <div className="chat" onKeyDown={event => {
    if (event.key === 'Escape' && !event.repeat && !isImeKey(event.nativeEvent) && !confirm.current?.open) stop();
  }}>
    <header>
      <strong title={directory}>{folder}</strong>
      <span>{live ? agent : 'Simulated'}</span>
      <span className="session-status">{live?.status ?? 'Mock'}</span>
      <SettingsButton onOpen={onSettings} />
      <button disabled={live?.status === 'Closing…'} onClick={() => turns.length || draft ? confirm.current?.showModal() : onEnd()}>End Session</button>
    </header>
    <History turns={turns} live={live} />
    <div className="column composer">
      <textarea ref={field} rows={2} autoFocus placeholder="Message…" aria-label="Message"
        value={draft} onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || isImeKey(event.nativeEvent)) return;
          event.preventDefault();
          if (!event.repeat && !busy) send();
        }} />
      <div className="composer-bar">
        {live ? <span className="draft-label">Draft only</span> : <label>Sample
          <select value={sample} disabled={busy} onChange={event => setSample(event.target.value as Sample)}>
            {samples.map(name => <option key={name}>{name}</option>)}
          </select>
        </label>}
        <button className="submit" title={busy ? 'Stop (Esc)' : 'Send (Enter)'} aria-label={busy ? 'Stop' : 'Send'}
          disabled={!!live || (!busy && !draft.trim())} onClick={busy ? stop : send}>
          {busy ? <Square size={13} fill="currentColor" /> : <ArrowUp size={17} />}
        </button>
      </div>
    </div>
    <dialog ref={confirm} aria-labelledby="end-title">
      <h2 id="end-title">End this session?</h2>
      <p>{busy && 'Playback will stop. '}Messages and drafts will be lost.</p>
      <div>
        <button onClick={() => confirm.current?.close()}>Cancel</button>
        <button onClick={() => { confirm.current?.close(); onEnd(); }}>{busy ? 'Stop and End' : 'End Session'}</button>
      </div>
    </dialog>
  </div>;
}
