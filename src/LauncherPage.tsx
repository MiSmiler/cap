import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { Bot, ChevronDown, Folder, FolderOpen, History, Plus, X } from 'lucide-react';
import { SettingsButton } from './Settings';
import type { Setup } from './Tabs';
import { useModal } from './useModal';

export const RecentFolders = createContext<{ paths: string[]; remove: (path: string) => void }>({ paths: [], remove: () => {} });

function FolderPicker({ initial, select, cancel }: {
  initial: string; select: (path: string) => void; cancel: () => void;
}) {
  const { paths, remove } = useContext(RecentFolders);
  const dialog = useModal();
  const input = useRef<HTMLInputElement>(null);
  const [path, setPath] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    input.current?.select();
  }, []);

  async function choose(candidate: string | null) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const value = candidate ?? await open({ directory: true, multiple: false, title: 'Choose working directory' });
      if (!value) return;
      setPath(value);
      await invoke('validate_directory', { directory: value });
      if (dialog.current?.open) select(value);
    } catch (reason) {
      setError(typeof reason === 'string' ? reason : 'Could not select the folder. Check the path and try again.');
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  }

  return <dialog ref={dialog} className="folder-picker" aria-label="Working directory" onCancel={cancel}
    onClick={event => { if (event.target === event.currentTarget) cancel(); }}>
    <form onSubmit={event => { event.preventDefault(); void choose(path.trim()); }}>
      <header className="dialog-title"><h2>Working directory</h2>
        <button type="button" className="icon" aria-label="Close folder picker" onClick={cancel}><X size={16} /></button>
      </header>
      <div className="directory">
        <input ref={input} aria-label="Working directory" autoComplete="off" spellCheck={false} placeholder="Enter a folder path"
          value={path} readOnly={busy} aria-invalid={!!error} onChange={event => { setPath(event.target.value); setError(''); }} />
        <button type="button" onClick={() => choose(null)} disabled={busy} aria-label="Browse for a folder" title="Browse for a folder">
          <FolderOpen size={16} />
        </button>
      </div>
      {error && <p className="start-error" role="alert">{error}</p>}
      {paths.length > 0 && <div className="recent-folders" aria-label="Recent folders">
        {paths.map(entry => <div key={entry}>
          <button type="button" title={entry} disabled={busy} onClick={() => choose(entry)}>
            <span>{entry.split(/[\\/]/).filter(Boolean).at(-1) ?? entry}</span><small>{entry}</small>
          </button>
          <button type="button" className="icon" disabled={busy} title="Remove from recent folders"
            aria-label={`Remove ${entry} from recent folders`} onClick={() => remove(entry)}><X size={14} /></button>
        </div>)}
      </div>}
      <div className="folder-actions">
        <button className="primary" disabled={busy || !path.trim()}>Select</button>
      </div>
    </form>
  </dialog>;
}

export function LauncherPage({ setup, configure, start, resume, openSettings }: {
  resume: () => void;
  setup: Setup; configure: (setup: Setup) => void; start: () => void; openSettings: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const primary = useRef<HTMLButtonElement>(null);
  const { directory, mock } = setup;
  const folder = directory.split(/[\\/]/).filter(Boolean).at(-1) ?? directory;
  function update(next: Setup) {
    configure(next);
    setPicking(false);
    requestAnimationFrame(() => primary.current?.focus());
  }
  return <main>
    <div className="launcher-page">
      <div className="launch-actions">
        <button ref={primary} className="primary" disabled={!directory} onClick={start}><Plus size={16} /> New Session</button>
        <button disabled={!directory || mock} title={mock ? 'Mock sessions have no history' : undefined} onClick={resume}>
          <History size={16} /> Resume Session
        </button>
      </div>
      <div className="status-bar">
        <button className="work-folder" title={directory || 'Choose folder'} onClick={() => setPicking(true)}>
          <Folder size={14} /><span>{folder || 'Choose folder'}</span><ChevronDown size={12} />
        </button>
        <div className="agent">
          <Bot size={15} />
          <select aria-label="Agent" value={mock ? 'mock' : 'agy'} onChange={event => update({ directory, mock: event.target.value === 'mock' })}>
            <option value="agy">Antigravity</option>
            {import.meta.env.DEV && <option value="mock">Mock</option>}
          </select>
        </div>
        <SettingsButton onOpen={openSettings} />
      </div>
      {picking && <FolderPicker initial={directory} select={path => update({ directory: path, mock })} cancel={() => setPicking(false)} />}
    </div>
  </main>;
}
