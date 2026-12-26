import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { ChevronDown, FolderOpen } from 'lucide-react';
import './style.css';
import { Chat } from './Chat';
import { StatusBar } from './StatusBar';
import { useAgent } from './agent';
import { Tabs, type Summary } from './Tabs';
import { SettingsDialog, applyAppearance, type Preferences } from './Settings';

const agent = 'Antigravity';

function StartSession({ initialDirectory, settings, onStart }: {
  initialDirectory: string;
  settings: Preferences;
  onStart: (directory: string, mock: boolean) => Promise<void>;
}) {
  const uid = useId();
  const [mock, setMock] = useState(false);
  const [directory, setDirectory] = useState(initialDirectory);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [startError, setStartError] = useState('');
  useEffect(() => setStartError(''), [settings]);
  const input = useRef<HTMLInputElement>(null);

  function updateDirectory(value: string) {
    setDirectory(value);
    setError('');
    setStartError('');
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
    setError('');
    setStartError('');
    try {
      await invoke('validate_directory', { directory });
    } catch (reason) {
      setError(typeof reason === 'string' ? reason : 'Could not check the folder. Please try again.');
      input.current?.focus();
      setBusy(false);
      return;
    }
    try {
      if (input.current?.isConnected) await onStart(directory, mock);
    } catch (reason) {
      setStartError(typeof reason === 'string' ? reason : 'Could not start the session. Please try again.');
      setBusy(false);
    }
  }

  return (
    <main>
      <form onSubmit={start}>
        <h1>New session</h1>
        <label htmlFor={uid}>Working directory</label>
        <div className="directory">
          <input id={uid} ref={input} autoFocus autoComplete="off" spellCheck={false}
            placeholder="Enter a folder path" value={directory} readOnly={busy}
            aria-invalid={!!error} aria-describedby={error ? `${uid}-error` : undefined}
            onChange={event => updateDirectory(event.target.value)} />
          <button type="button" onClick={browse} disabled={busy}
            aria-label="Browse for a folder" title="Browse for a folder">
            <FolderOpen size={16} aria-hidden="true" />
          </button>
        </div>
        {error && <p className="start-error" id={`${uid}-error`} role="alert">{error}</p>}
        <label htmlFor={`${uid}-agent`}>Agent</label>
        <div className="actions">
          <div className="agent">
            <select id={`${uid}-agent`} disabled={busy} value={mock ? 'mock' : 'agy'} onChange={event => {
              setMock(event.target.value === 'mock');
              setStartError('');
            }}>
              <option value="agy">{agent}</option>
              {import.meta.env.DEV && <option value="mock">Mock</option>}
            </select>
            <ChevronDown size={14} aria-hidden="true" />
          </div>
          <button className="primary" disabled={busy || !directory.trim()}>Start Session</button>
        </div>
        {startError && <p className="start-error" role="alert">{startError}</p>}
      </form>
    </main>
  );
}

function Session({ initialDirectory, settings, configured, remember, report, openSettings }: {
  openSettings: () => void;
  initialDirectory: string; settings: Preferences; configured: boolean;
  remember: (directory: string) => void; report: (summary: Summary) => void;
}) {
  const live = useAgent();
  const [directory, setDirectory] = useState('');
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  async function start(path: string, mock: boolean) {
    if (!configured) throw 'Could not load proxy preferences. Fix Settings or restart Cap before starting a session.';
    if (mock) {
      if (settings.use_proxy && settings.check_proxy) await invoke('check_proxy', { settings });
    } else {
      await live.start(path, settings);
    }
    if (!mounted.current) return;
    setDirectory(path);
    remember(path);
  }
  return directory ? <Chat directory={directory} agent={agent} connection={live} report={report} openSettings={openSettings} />
    : <>
      <StartSession initialDirectory={initialDirectory} settings={settings} onStart={start} />
      <StatusBar settings={openSettings} />
    </>;
}

function App({ initial, lastDirectory, warning, configLoaded }: {
  initial: Preferences; configLoaded: boolean; lastDirectory: string; warning: string;
}) {
  const [directory, setDirectory] = useState(lastDirectory);
  const [settings, setSettings] = useState(initial);
  const [configured, setConfigured] = useState(configLoaded);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState(warning);
  function remember(path: string) {
    setDirectory(path);
    invoke('remember_directory', { directory: path }).catch(() => setNotice('Could not remember the working directory.'));
  }
  const openSettings = () => setEditing(true);
  return <>
    <Tabs settings={openSettings}>{report => <Session initialDirectory={directory} settings={settings} openSettings={openSettings}
      configured={configured} remember={remember} report={report} />}</Tabs>
    {notice && <div className="notice" role="alert">{notice}<button onClick={() => setNotice('')}>Dismiss</button></div>}
    {editing && <SettingsDialog initial={settings} onClose={saved => {
      if (saved) {
        setSettings(saved);
        setConfigured(true);
      }
      setEditing(false);
    }} />}
  </>;
}

async function launch() {
  const [config, state] = await Promise.allSettled([
    invoke<Preferences>('load_settings'), invoke<{ last_directory: string }>('load_state'),
  ]);
  const initial: Preferences = config.status === 'fulfilled' ? config.value : {
    theme: 'light', font_size: 14, use_proxy: false, check_proxy: true, proxy_url: '',
  };
  applyAppearance(initial);
  const warning = [config, state].flatMap(result => result.status === 'rejected'
    ? [typeof result.reason === 'string' ? result.reason : 'Could not load preferences.'] : []).join(' ');
  createRoot(document.getElementById('root')!).render(<App initial={initial} warning={warning} configLoaded={config.status === 'fulfilled'}
    lastDirectory={state.status === 'fulfilled' ? state.value.last_directory : ''} />);
}

void launch();
