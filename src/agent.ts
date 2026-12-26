import { Channel, invoke } from '@tauri-apps/api/core';
import { useLayoutEffect, useRef, useState } from 'react';
import { applyEvent, replay, type HistoryItem, type SessionEvent, type Turn } from './session';
import type { Preferences } from './Settings';

export type SessionEntry = { id: string; title?: string | null; updatedAt?: string | null };

type AgentEvent =
  | { kind: 'creating' | 'permissionCancelled' }
  | { kind: 'ready'; id: string }
  | { kind: 'sessions'; entries: SessionEntry[] }
  | { kind: 'loadFailed'; message: string }
  | { kind: 'history'; items: HistoryItem[] }
  | { kind: 'title'; title: string }
  | { kind: 'text'; text: string }
  | { kind: 'turn'; turn: number; event: SessionEvent }
  | { kind: 'failed'; message: string };

export type AgentView = {
  status: 'Initializing…' | 'Creating session…' | 'Ready' | 'Working…' | 'Stopping…' | 'Disconnected' | 'Closing…';
  turns: Turn[];
  text: string;
  error?: string;
  sessionId?: string;
  entries?: SessionEntry[];
  loading?: string;
  permissionCancelled?: boolean;
  title?: string;
};

function update(view: AgentView, event: AgentEvent, now: number): AgentView {
  switch (event.kind) {
    case 'title': return { ...view, title: event.title.trim() };
    case 'creating': return { ...view, status: 'Creating session…' };
    case 'sessions': return { ...view, entries: event.entries };
    case 'loadFailed': return { ...view, loading: undefined, error: event.message };
    case 'history': return { ...view, turns: replay(event.items) };
    case 'ready': return { ...view, status: 'Ready', sessionId: event.id, entries: undefined, loading: undefined };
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
      return { ...view, turns, status: 'Disconnected', loading: undefined, error: event.message };
    }
  }
}

export function useAgent() {
  const current = useRef<Channel<AgentEvent> | null>(null);
  const [view, setView] = useState<AgentView | null>(null);
  const active = useRef<number | null>(null);

  function disconnect() {
    const events = current.current;
    current.current = null;
    if (events) void invoke('end_agent', { id: events.id }).catch(() => console.error('Could not close agent.'));
  }
  useLayoutEffect(() => disconnect, []);

  async function start(directory: string, settings: Preferences | null, mock: boolean, onReady: () => void, resume = false) {
    const previous = current.current;
    const events = new Channel<AgentEvent>();
    current.current = events;
    active.current = null;
    setView({ status: 'Initializing…', text: '', turns: [] });
    let connected = false;
    events.onmessage = event => {
      if (current.current !== events) return;
      if (event.kind === 'failed' || (event.kind === 'turn' && event.turn === active.current && event.event.kind === 'finish')) {
        active.current = null;
      }
      if (event.kind === 'ready') {
        connected = true;
        onReady();
      }
      if (event.kind === 'failed' && resume && !connected) disconnect();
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
      await invoke('start_agent', { directory, settings, events, resume });
      if (current.current !== events) await invoke('end_agent', { id: events.id });
    } catch (error) {
      if (current.current !== events) return;
      current.current = null;
      const message = typeof error === 'string' ? error : error instanceof Error ? error.message : 'Could not start the session.';
      setView({ status: 'Disconnected', error: message, text: '', turns: [] });
    }
  }

  function load(entry: SessionEntry) {
    const events = current.current;
    if (!events || !view?.entries || view.loading || view.status === 'Disconnected') return;
    setView({ ...view, loading: entry.id, title: entry.title?.trim(), error: undefined });
    invoke('load_session', { id: events.id, sessionId: entry.id }).catch(() => {
      if (current.current !== events) return;
      setView(prev => prev && update(prev, { kind: 'failed', message: 'Could not contact the agent. Reconnect to try again.' }, 0));
    });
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

  return { view, start, load, disconnect, choose, prompt, stop };
}
