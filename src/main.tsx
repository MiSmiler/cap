import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import './style.css';
import { Chat } from './Chat';
import { Launcher } from './Launcher';
import { useAgent } from './agent';
import { Tabs, type Setup, type Summary } from './Tabs';
import { SettingsDialog, applyAppearance, type Preferences } from './Settings';

function Session({ setup, configure, settings, configured, remember, report, openSettings }: {
  setup: Setup; configure: (setup: Setup) => void; openSettings: () => void;
  settings: Preferences; configured: boolean;
  remember: (directory: string) => void; report: (summary: Summary) => void;
}) {
  const live = useAgent();
  const [started, setStarted] = useState(false);
  async function start() {
    if (!configured) throw 'Could not load proxy preferences. Fix Settings or restart Cap before starting a session.';
    if (setup.mock) {
      if (settings.use_proxy && settings.check_proxy) await invoke('check_proxy', { settings });
    } else {
      await live.start(setup.directory, settings);
    }
    setStarted(true);
    remember(setup.directory);
  }
  return started ? <Chat directory={setup.directory} agent="Antigravity" connection={live} report={report} openSettings={openSettings} />
    : <Launcher setup={setup} configure={configure} start={start} openSettings={openSettings} />;
}

function App({ initial, lastDirectory, warning, configLoaded }: {
  initial: Preferences; configLoaded: boolean; lastDirectory: string; warning: string;
}) {
  const [settings, setSettings] = useState(initial);
  const [configured, setConfigured] = useState(configLoaded);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState(warning);
  function remember(path: string) {
    invoke('remember_directory', { directory: path }).catch(() => setNotice('Could not remember the working directory.'));
  }
  const openSettings = () => setEditing(true);
  return <>
    <Tabs initial={{ directory: lastDirectory, mock: false }} settings={openSettings}>
      {(report, setup, configure) => <Session setup={setup} configure={configure} settings={settings} openSettings={openSettings}
        configured={configured} remember={remember} report={report} />}
    </Tabs>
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
