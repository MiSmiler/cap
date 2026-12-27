import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import './style.css';
import { installTextMenu } from './textMenu';
import { ChatPage } from './ChatPage';
import { LauncherPage, RecentFolders } from './LauncherPage';
import { useAgent } from './agent';
import { SessionPicker } from './SessionPicker';
import { Tabs, type Setup, type PageSummary } from './Tabs';
import { SettingsDialog, applyAppearance, type Preferences } from './Settings';

function PageContent({ setup, configure, settings, configured, remember, report, openSettings, save }: {
  save: (settings: Preferences) => Promise<void>;
  setup: Setup; configure: (setup: Setup) => void; openSettings: () => void;
  settings: Preferences; configured: boolean;
  remember: (directory: string) => void; report: (summary: PageSummary) => void;
}) {
  const live = useAgent();
  const [stage, setStage] = useState<'launcher' | 'session-picker' | 'chat'>('launcher');
  function connect(resume: boolean) {
    setStage(resume ? 'session-picker' : 'chat');
    void live.start(setup.directory, configured ? settings : null, setup.mock, () => {
      remember(setup.directory);
      setStage('chat');
    }, resume);
  }
  if (stage === 'chat') return <ChatPage directory={setup.directory} agent={setup.mock ? 'Mock' : 'Antigravity'} connection={live}
    retry={() => connect(false)} report={report} openSettings={openSettings}
    saveDefault={value => save({ ...settings, model_defaults: { ...settings.model_defaults, [setup.mock ? 'mock' : 'agy']: value } })} />;
  return <>
    <LauncherPage setup={setup} configure={configure} start={() => connect(false)} resume={() => connect(true)} openSettings={openSettings} />
    {stage === 'session-picker' && live.view && <SessionPicker directory={setup.directory} view={live.view} load={live.load}
      cancel={() => { live.disconnect(); setStage('launcher'); }} reconnect={() => connect(true)} />}
  </>;
}

function App({ initial, recent, warning, configLoaded }: {
  initial: Preferences; configLoaded: boolean; recent: string[]; warning: string;
}) {
  const [settings, setSettings] = useState(initial);
  const [configured, setConfigured] = useState(configLoaded);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState(warning);
  const [paths, setPaths] = useState(recent);
  function remember(directory: string, remove = false) {
    invoke<string[]>('remember_directory', { directory, remove }).then(setPaths).catch(() => setNotice('Could not save recent folders.'));
  }
  const openSettings = () => setEditing(true);
  async function save(next: Preferences) {
    await invoke('save_settings', { settings: next });
    setSettings(next);
  }
  return <>
    <RecentFolders.Provider value={{ paths, remove: path => remember(path, true) }}>
      <Tabs initial={{ directory: paths[0] ?? '', mock: false }} settings={openSettings}>
        {(report, setup, configure) => <PageContent setup={setup} save={save} configure={configure} settings={settings} openSettings={openSettings}
          configured={configured} remember={remember} report={report} />}
      </Tabs>
    </RecentFolders.Provider>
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
    invoke<Preferences>('load_settings'), invoke<{ recent: string[] }>('load_state'),
  ]);
  const initial: Preferences = config.status === 'fulfilled' ? config.value : {
    theme: 'light', font_size: 14, use_proxy: false, check_proxy: true, proxy_url: '',
  };
  applyAppearance(initial);
  const warning = [config, state].flatMap(result => result.status === 'rejected'
    ? [typeof result.reason === 'string' ? result.reason : 'Could not load preferences.'] : []).join(' ');
  createRoot(document.getElementById('root')!).render(<App initial={initial} warning={warning} configLoaded={config.status === 'fulfilled'}
    recent={state.status === 'fulfilled' ? state.value.recent : []} />);
}

installTextMenu();
void launch();
