import { Channel, invoke } from '@tauri-apps/api/core';
import { useLayoutEffect, useRef, useState } from 'react';
import { applyEvent, type SessionEvent, type Turn } from './session';
import type { Preferences } from './Settings';

type AgentEvent =
  | { kind: 'creating' | 'ready' | 'permissionCancelled' }
  | { kind: 'title'; title: string }
  | { kind: 'text'; text: string }
  | { kind: 'turn'; turn: number; event: SessionEvent }
  | { kind: 'failed'; message: string };

export type AgentView = {
  status: 'Initializing…' | 'Creating session…' | 'Ready' | 'Working…' | 'Stopping…' | 'Disconnected' | 'Closing…';
  turns: Turn[];
  text: string;
  error?: string;
  permissionCancelled?: boolean;
  title?: string;
};

function update(view: AgentView, event: AgentEvent, now: number): AgentView {
  switch (event.kind) {
    case 'title': return { ...view, title: event.title.trim() };
    case 'creating': return { ...view, status: 'Creating session…' };
    case 'ready': return { ...view, status: 'Ready' };
    case 'text': return { ...view, text: view.text + event.text };
    case 'permissionCancelled': return { ...view, permissionCancelled: true };
    case 'turn': {
      const current = view.turns[event.turn];
      if (current?.status !== 'running') return view;
      const turns = view.turns.slice();
      turns[event.turn] = applyEvent(current, event.event, now);
      return { ...view, turns, status: event.event.kind === 'finish' ? 'Ready' : view.status };
    }
    case 'failed': {
      const turns = view.turns.slice();
      const last = turns.at(-1);
      if (last?.status === 'running') {
        turns[turns.length - 1] = applyEvent(last, { kind: 'finish', result: 'interrupted' }, now);
      }
      return { ...view, turns, status: 'Disconnected', error: event.message };
    }
  }
}

export function useAgent() {
  const current = useRef<Channel<AgentEvent> | null>(null);
  const [view, setView] = useState<AgentView | null>(null);
  const active = useRef<number | null>(null);

  useLayoutEffect(() => () => {
    const events = current.current;
    current.current = null;
    if (events) void invoke('end_agent', { id: events.id }).catch(() => console.error('Could not close agent.'));
  }, []);

  async function start(directory: string, settings: Preferences | null, mock: boolean, onReady: () => void) {
    const previous = current.current;
    const events = new Channel<AgentEvent>();
    current.current = events;
    active.current = null;
    setView({ status: 'Initializing…', text: '', turns: [] });
    events.onmessage = event => {
      if (current.current !== events) return;
      if (event.kind === 'failed' || (event.kind === 'turn' && event.turn === active.current && event.event.kind === 'finish')) {
        active.current = null;
      }
      if (event.kind === 'ready') onReady();
      const now = performance.now();
      setView(prev => prev && update(prev, event, now));
    };
    try {
      if (previous) await invoke('end_agent', { id: previous.id });
      await invoke('validate_directory', { directory });
      if (current.current !== events) return;
      if (!settings) throw new Error('Could not load proxy preferences. Fix Settings or restart Cap before starting a session.');
      if (mock) {
        if (settings.use_proxy && settings.check_proxy) await invoke('check_proxy', { settings });
        if (current.current !== events) return;
        current.current = null;
        setView(null);
        onReady();
        return;
      }
      await invoke('start_agent', { directory, settings, events });
      if (current.current !== events) await invoke('end_agent', { id: events.id });
    } catch (error) {
      if (current.current !== events) return;
      current.current = null;
      const message = typeof error === 'string' ? error : error instanceof Error ? error.message : 'Could not start the session.';
      setView({ status: 'Disconnected', error: message, text: '', turns: [] });
    }
  }

  function prompt(text: string) {
    const events = current.current;
    if (!events || active.current !== null || view?.status !== 'Ready' || !text.trim()) return false;
    const turn = view.turns.length;
    active.current = turn;
    const entry: Turn = { prompt: text, sentAt: performance.now(), blocks: [], status: 'running' };
    setView(prev => prev && { ...prev, status: 'Working…', turns: [...prev.turns, entry] });
    invoke('send_prompt', { id: events.id, turn, text }).catch(() => {
      if (current.current !== events || active.current !== turn) return;
      active.current = null;
      const now = performance.now();
      setView(prev => prev && update(prev, { kind: 'turn', turn, event: {
        kind: 'finish', result: 'failed', message: 'Could not submit this prompt. It was not retried.',
      } }, now));
    });
    return true;
  }

  function stop() {
    const events = current.current;
    const turn = active.current;
    if (!events || turn === null || view?.status !== 'Working…') return;
    setView(prev => prev && { ...prev, status: 'Stopping…' });
    invoke('cancel_prompt', { id: events.id, turn }).catch(() => {
      if (current.current !== events || active.current !== turn) return;
      const now = performance.now();
      setView(prev => prev && update({ ...prev, status: 'Working…' }, { kind: 'turn', turn, event: {
        kind: 'notice', message: 'Could not send the stop request. Try again.',
      } }, now));
    });
  }

  async function choose(key: number, option: string) {
    const events = current.current;
    if (!events || view?.status !== 'Working…') throw new Error('Session unavailable.');
    await invoke('choose_permission', { id: events.id, key, option });
  }

  return { view, start, choose, prompt, stop };
}
