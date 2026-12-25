import { Channel, invoke } from '@tauri-apps/api/core';
import { useRef, useState } from 'react';
import type { Preferences } from './Settings';

type AgentEvent =
  | { kind: 'creating' | 'ready' | 'permissionCancelled' }
  | { kind: 'text'; text: string }
  | { kind: 'failed'; message: string };

export type AgentView = {
  status: 'Initializing…' | 'Creating session…' | 'Ready' | 'Disconnected' | 'Closing…';
  text: string;
  error?: string;
  permissionCancelled?: boolean;
};

function update(view: AgentView, event: AgentEvent): AgentView {
  switch (event.kind) {
    case 'creating': return { ...view, status: 'Creating session…' };
    case 'ready': return { ...view, status: 'Ready' };
    case 'text': return { ...view, text: view.text + event.text };
    case 'permissionCancelled': return { ...view, permissionCancelled: true };
    case 'failed': return { ...view, status: 'Disconnected', error: event.message };
  }
}

export function useAgent() {
  const current = useRef<Channel<AgentEvent> | null>(null);
  const [view, setView] = useState<AgentView | null>(null);

  async function start(directory: string, settings: Preferences) {
    const events = new Channel<AgentEvent>();
    current.current = events;
    setView({ status: 'Initializing…', text: '' });
    events.onmessage = event => {
      if (current.current === events) setView(prev => prev && update(prev, event));
    };
    try {
      await invoke('start_agent', { directory, settings, events });
    } catch (error) {
      current.current = null;
      setView(null);
      throw error;
    }
  }

  async function end() {
    const events = current.current;
    if (!events) return false;
    current.current = null;
    setView(prev => prev && { ...prev, status: 'Closing…' });
    try {
      await invoke('end_agent', { id: events.id });
      setView(null);
      return true;
    } catch {
      current.current = events;
      setView(prev => prev && { ...prev, status: 'Disconnected', error: 'Could not close the agent. Try End Session again.' });
      return false;
    }
  }

  return { view, start, end };
}
