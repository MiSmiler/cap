import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Minus, Plus, Settings as Gear, X } from 'lucide-react';
import './settings.css';

export type Preferences = {
  theme: 'light' | 'dark' | 'system';
  font_size: number;
  use_proxy: boolean;
  check_proxy: boolean;
  proxy_url: string;
};

export function applyAppearance(settings: Preferences) {
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.style.setProperty('--text', `${settings.font_size}px`);
}

export function SettingsButton({ onOpen }: { onOpen: () => void }) {
  return <button className="settings-button" type="button" title="Settings (Ctrl+,)" aria-label="Settings" onClick={onOpen}>
    <Gear size={16} aria-hidden="true" />
  </button>;
}

export function SettingsDialog({ initial, onClose }: {
  initial: Preferences;
  onClose: (saved?: Preferences) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    applyAppearance(draft);
  }, [draft]);

  function update(change: Partial<Preferences>) {
    setDraft({ ...draft, ...change });
    setError('');
  }

  function cancel() {
    if (saving) return;
    applyAppearance(initial);
    onClose();
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    const settings = { ...draft, proxy_url: draft.proxy_url.trim() };
    try {
      await invoke('save_settings', { settings });
      onClose(settings);
    } catch (reason) {
      setError(typeof reason === 'string' ? reason : 'Could not save settings.');
      setSaving(false);
    }
  }

  return <dialog className="settings" ref={dialog} aria-labelledby="settings-title"
    onCancel={event => { event.preventDefault(); cancel(); }}>
    <form onSubmit={save}>
      <fieldset disabled={saving}>
        <div className="settings-row">
          <h2 id="settings-title">Settings</h2>
          <button type="button" className="icon" aria-label="Close settings" onClick={cancel}><X size={16} /></button>
        </div>
        <h3>Appearance</h3>
        <label className="settings-row">Theme
          <select value={draft.theme} onChange={event => update({ theme: event.target.value as Preferences['theme'] })}>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
            <option value="system">System</option>
          </select>
        </label>
        <div className="settings-row">
          <span>Font size</span>
          <div className="stepper" role="group" aria-label="Font size">
            <button type="button" aria-label="Decrease font size" disabled={draft.font_size <= 12}
              onClick={() => update({ font_size: draft.font_size - 1 })}><Minus size={14} /></button>
            <output>{draft.font_size} px</output>
            <button type="button" aria-label="Increase font size" disabled={draft.font_size >= 24}
              onClick={() => update({ font_size: draft.font_size + 1 })}><Plus size={14} /></button>
          </div>
        </div>
        <h3>Network</h3>
        <label className="toggle"><input type="checkbox" checked={draft.use_proxy}
          onChange={event => update({ use_proxy: event.target.checked })} />Use custom HTTP proxy</label>
        <input type="text" aria-label="HTTP proxy URL" autoComplete="off" spellCheck={false}
          placeholder="http://127.0.0.1:7897" disabled={!draft.use_proxy} value={draft.proxy_url}
          onChange={event => update({ proxy_url: event.target.value })} />
        <p>Applies to new agents only. When off, agents inherit the environment.</p>
        <label className="toggle proxy-check">
          <input type="checkbox" checked={draft.check_proxy} disabled={!draft.use_proxy}
            onChange={event => update({ check_proxy: event.target.checked })} />
          Check proxy before starting an agent
        </label>
        <p>Block startup if the proxy port is unreachable.</p>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" onClick={cancel}>Cancel</button>
          <button className="primary">Save</button>
        </footer>
      </fieldset>
    </form>
  </dialog>;
}
