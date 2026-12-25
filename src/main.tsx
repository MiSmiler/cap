import { useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { ChevronDown, FolderOpen, MessageSquare } from 'lucide-react';
import './style.css';

const agent = 'Antigravity';

function StartSession({ initialDirectory, onStart }: {
  initialDirectory: string;
  onStart: (directory: string) => void;
}) {
  const [directory, setDirectory] = useState(initialDirectory);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);

  function updateDirectory(value: string) {
    setDirectory(value);
    setError('');
  }

  async function browse() {
    setBusy(true);
    try {
      const path = await open({ directory: true, multiple: false, title: 'Choose working directory' });
      if (path !== null) updateDirectory(path);
    } catch {
      setError('Could not open the folder picker. Enter a path instead.');
    } finally {
      setBusy(false);
    }
  }

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !directory.trim()) return;
    setBusy(true);
    try {
      await invoke('validate_directory', { directory });
      onStart(directory);
    } catch (reason) {
      setError(typeof reason === 'string' ? reason : 'Could not check the folder. Please try again.');
      input.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <form onSubmit={start}>
        <h1>New session</h1>
        <label htmlFor="directory">Working directory</label>
        <div className="directory">
          <input id="directory" ref={input} autoFocus autoComplete="off" spellCheck={false}
            placeholder="Enter a folder path" value={directory} readOnly={busy}
            aria-invalid={!!error} aria-describedby={error ? 'error' : undefined}
            onChange={event => updateDirectory(event.target.value)} />
          <button type="button" onClick={browse} disabled={busy}
            aria-label="Browse for a folder" title="Browse for a folder">
            <FolderOpen size={16} aria-hidden="true" />
          </button>
        </div>
        {error && <p id="error" role="alert">{error}</p>}
        <label htmlFor="agent">Agent</label>
        <div className="actions">
          <div className="agent">
            <select id="agent"><option>{agent}</option></select>
            <ChevronDown size={14} aria-hidden="true" />
          </div>
          <button className="primary" disabled={busy || !directory.trim()}>Start Session</button>
        </div>
      </form>
    </main>
  );
}

function App() {
  const [directory, setDirectory] = useState('');
  const [inSession, setInSession] = useState(false);

  if (!inSession) {
    return <StartSession initialDirectory={directory} onStart={path => {
      setDirectory(path);
      setInSession(true);
    }} />;
  }

  return (
    <main>
      <section className="preview">
        <span className="badge"><MessageSquare size={14} /> Simulated session</span>
        <h2>{agent}</h2>
        <p className="path">{directory}</p>
        <p>This is a preview. No agent is running.</p>
        <button autoFocus onClick={() => setInSession(false)}>
          Change directory
        </button>
      </section>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
