import { useLayoutEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { Bot, ChevronDown, Folder, FolderOpen, Plus } from 'lucide-react';
import { SettingsButton } from './Settings';
import type { Setup } from './Tabs';

function DirectoryPicker({ initial, select, cancel }: {
  initial: string; select: (path: string) => void; cancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [path, setPath] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    dialog.current?.showModal();
    input.current?.select();
  }, []);

  async function choose(browse: boolean) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const value = browse ? await open({ directory: true, multiple: false, title: 'Choose working directory' }) : path.trim();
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
    <form onSubmit={event => { event.preventDefault(); void choose(false); }}>
      <div className="directory">
        <input ref={input} aria-label="Working directory" autoComplete="off" spellCheck={false} placeholder="Enter a folder path"
          value={path} readOnly={busy} aria-invalid={!!error} onChange={event => { setPath(event.target.value); setError(''); }} />
        <button type="button" onClick={() => choose(true)} disabled={busy} aria-label="Browse for a folder" title="Browse for a folder">
          <FolderOpen size={16} />
        </button>
      </div>
      {error && <p className="start-error" role="alert">{error}</p>}
      <div className="folder-actions">
        <button type="button" onClick={cancel}>Cancel</button>
        <button className="primary" disabled={busy || !path.trim()}>Select</button>
      </div>
    </form>
  </dialog>;
}

export function Launcher({ setup, configure, start, openSettings }: {
  setup: Setup; configure: (setup: Setup) => void; start: () => Promise<void>; openSettings: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const primary = useRef<HTMLButtonElement>(null);
  const { directory, mock } = setup;
  const folder = directory.split(/[\\/]/).filter(Boolean).at(-1) ?? directory;
  function update(next: Setup) {
    configure(next);
    setPicking(false);
    setError('');
    requestAnimationFrame(() => primary.current?.focus());
  }
  async function launch() {
    if (busy || !directory) return;
    setBusy(true);
    setError('');
    try {
      await invoke('validate_directory', { directory });
      if (primary.current?.isConnected) await start();
    } catch (reason) {
      setError(typeof reason === 'string' ? reason : 'Could not start the session. Please try again.');
      setBusy(false);
    }
  }
  return <main>
    <div className="launcher">
      <button ref={primary} className="primary" disabled={busy || !directory} onClick={launch}><Plus size={16} /> New Session</button>
      <div className="status-bar">
        <button className="work-folder" title={directory || 'Choose folder'} disabled={busy} onClick={() => setPicking(true)}>
          <Folder size={14} /><span>{folder || 'Choose folder'}</span><ChevronDown size={12} />
        </button>
        <div className="agent">
          <Bot size={15} />
          <select aria-label="Agent" disabled={busy} value={mock ? 'mock' : 'agy'} onChange={event => update({ directory, mock: event.target.value === 'mock' })}>
            <option value="agy">Antigravity</option>
            {import.meta.env.DEV && <option value="mock">Mock</option>}
          </select>
        </div>
        <SettingsButton onOpen={openSettings} />
      </div>
      {error && <p className="start-error" role="alert">{error}</p>}
      {picking && <DirectoryPicker initial={directory} select={path => update({ directory: path, mock })} cancel={() => setPicking(false)} />}
    </div>
  </main>;
}
