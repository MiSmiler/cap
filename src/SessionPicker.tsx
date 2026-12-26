import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Folder, LoaderCircle, Search, X } from 'lucide-react';
import { OpenSessions } from './Tabs';
import type { AgentView, SessionEntry } from './agent';
import { useModal } from './useModal';
import './picker.css';

function title(entry: SessionEntry) {
  return entry.title?.trim() || `Untitled Session · ${entry.id.slice(0, 8)}`;
}

const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export function SessionPicker({ directory, view, load, cancel, reconnect }: {
  directory: string; view: AgentView; load: (entry: SessionEntry) => void; cancel: () => void; reconnect: () => void;
}) {
  const dialog = useModal();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const open = useContext(OpenSessions);
  const offline = view.status === 'Disconnected';
  const disabled = !!view.loading || offline;
  const entries = useMemo(() => (view.entries ?? []).map(entry => ({ entry, name: title(entry), time: Date.parse(entry.updatedAt ?? '') }))
    .sort((a, b) => (b.time || 0) - (a.time || 0)), [view.entries]);
  const folder = directory.split(/[\\/]/).filter(Boolean).at(-1) ?? directory;
  const term = query.trim().toLowerCase();
  const matches = entries.filter(({ name, entry }) => name.toLowerCase().includes(term) || entry.id.toLowerCase().includes(term));
  const selected = Math.min(index, matches.length - 1);
  useLayoutEffect(() => {
    dialog.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [selected, query, view.entries]);

  function choose(entry: SessionEntry) {
    if (disabled) return;
    const jump = open.get(entry.id);
    if (jump) jump();
    else load(entry);
  }

  return <dialog ref={dialog} className="session-picker" aria-label="Resume Session" onCancel={cancel}
    onClick={event => { if (event.target === event.currentTarget) cancel(); }}>
    <div>
      <div className="picker-search">
        <Search size={16} />
        <input ref={input} role="combobox" aria-label="Search sessions" placeholder="Search sessions…" value={query}
          autoComplete="off" spellCheck={false} aria-expanded aria-controls="session-options"
          aria-activedescendant={selected >= 0 ? `session-${selected}` : undefined}
          onChange={event => { setQuery(event.target.value); setIndex(0); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229 || !matches.length) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setIndex((selected + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
            } else if (event.key === 'Enter' && !event.repeat) {
              event.preventDefault();
              choose(matches[selected].entry);
            }
          }} />
        <button className="icon" aria-label="Close session picker" onClick={cancel}><X size={16} /></button>
      </div>
      {view.error && <div className="picker-error" role="alert">{view.error}
        {offline && <button onClick={() => { reconnect(); input.current?.focus(); }}>Reconnect</button>}
      </div>}
      {!offline && !view.entries && <p role="status"><LoaderCircle size={15} className="running" /> Loading sessions…</p>}
      {view.entries && !matches.length && <p role="status">{entries.length ? 'No matching sessions.' : 'No sessions in this folder.'}</p>}
      <div id="session-options" role="listbox" aria-label="Sessions">
        {matches.map(({ entry, name, time }, i) => <button key={entry.id} id={`session-${i}`} role="option" tabIndex={-1}
          title={`${name}\nSession ID: ${entry.id}${Number.isFinite(time) ? `\nUpdated: ${new Date(time).toLocaleString()}` : ''}`}
          aria-selected={selected === i} disabled={disabled} onMouseDown={event => event.preventDefault()}
          onClick={() => choose(entry)}>
          <span>{name}</span>
          {view.loading === entry.id ? <LoaderCircle className="running" size={15} aria-label="Loading" />
            : open.has(entry.id) && <strong>Open</strong>}
          {Number.isFinite(time) && <time dateTime={entry.updatedAt!}>{date.format(time)}</time>}
        </button>)}
      </div>
      <footer className="picker-scope" title={directory}>
        <Folder size={13} /><span>{folder}</span>
        {view.entries && <small>{term ? `${matches.length} / ${entries.length}` : `${entries.length} ${entries.length === 1 ? 'session' : 'sessions'}`}</small>}
      </footer>
    </div>
  </dialog>;
}
