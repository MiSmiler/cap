import { Channel, invoke } from '@tauri-apps/api/core';
import { useLayoutEffect, useRef, useState } from 'react';
import { applyEvent, replay, type HistoryItem, type SessionEvent, type Turn } from './session';
import { applyPreference, readConfig, type AcpOption, type ModelConfig, type ModelDefault } from './config';
import type { Preferences } from './Settings';
import { createMock, lastSimulation, rememberSimulation, scenarios, type Simulation } from './mock';

export type SessionEntry = { id: string; title?: string | null; updatedAt?: string | null };
export type AgentEvent =
  | { kind: 'config'; config?: ModelConfig }
  | { kind: 'creating' | 'permissionCancelled' }
  | { kind: 'ready'; id: string }
  | { kind: 'sessions'; entries: SessionEntry[] }
  | { kind: 'loadFailed'; message: string }
  | { kind: 'history'; items: HistoryItem[] }
  | { kind: 'title'; title: string }
  | { kind: 'text'; text: string }
  | { kind: 'turn'; turn: number; event: SessionEvent }
  | { kind: 'failed'; message: string };

export interface AgentSession {
  start(directory: string, settings: Preferences, resume: boolean): Promise<void>;
  load?(sessionId: string): Promise<void>;
  configure(id: string, value: string): Promise<ModelConfig>;
  prompt(turn: number, text: string): Promise<void>;
  stop(turn: number): Promise<void>;
  choose(key: number, option: string): Promise<void>;
  close(): Promise<void>;
}

function acpSession(emit: (event: AgentEvent) => void): AgentSession {
  const events = new Channel<AgentEvent | { kind: 'options'; options: AcpOption[] }>();
  events.onmessage = event => emit(event.kind === 'options' ? { kind: 'config', config: readConfig(event.options) } : event);
  const id = events.id;
  return {
    start: (directory, settings, resume) => invoke('start_agent', { directory, settings, events, resume }),
    async configure(configId, value) {
      const config = readConfig(await invoke<AcpOption[]>('configure_session', { id, configId, value }));
      if (!config) throw new Error('Missing model configuration.');
      return config;
    },
    load: sessionId => invoke('load_session', { id, sessionId }),
    prompt: (turn, text) => invoke('send_prompt', { id, turn, text }),
    stop: turn => invoke('cancel_prompt', { id, turn }),
    choose: (key, option) => invoke('choose_permission', { id, key, option }),
    close: () => invoke('end_agent', { id }),
  };
}

export type AgentView = {
  status: 'Initializing…' | 'Creating session…' | 'Ready' | 'Working…' | 'Stopping…' | 'Disconnected' | 'Closing…';
  config?: ModelConfig;
  configuring?: boolean;
  configError?: string;
  failedDefault?: ModelDefault;
  turns: Turn[];
  text: string;
  error?: string;
  sessionId?: string;
  entries?: SessionEntry[];
  loading?: string;
  permissionCancelled?: boolean;
  title?: string;
};

function matchesDefault(config: ModelConfig | undefined, desired: ModelDefault) {
  return config?.model.currentValue === desired.model &&
    (desired.effort == null || config.effort?.currentValue === desired.effort);
}

export function update(view: AgentView, event: AgentEvent, now: number): AgentView {
  switch (event.kind) {
    case 'config':
      if (view.failedDefault && matchesDefault(event.config, view.failedDefault)) {
        return { ...view, config: event.config, configError: undefined, failedDefault: undefined };
      }
      return { ...view, config: event.config };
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
  const current = useRef<AgentSession | null>(null);
  const [view, setView] = useState<AgentView | null>(null);
  const [simulation, setSimulation] = useState(lastSimulation);
  const selected = useRef(simulation);
  const [mock, setMock] = useState(false);
  const active = useRef<number | null>(null);
  const changing = useRef(false);
  const latest = useRef<ModelConfig | undefined>(undefined);

  function disconnect() {
    const session = current.current;
    current.current = null;
    void session?.close().catch(() => console.error('Could not close agent.'));
  }
  useLayoutEffect(() => disconnect, []);

  async function start(directory: string, settings: Preferences | null, simulate: boolean, onReady: () => void, resume = false) {
    const previous = current.current;
    const session = import.meta.env.DEV && simulate ? createMock(emit, () => selected.current) : acpSession(emit);
    current.current = session;
    setMock(simulate);
    changing.current = false;
    latest.current = undefined;
    active.current = null;
    setView({ status: 'Initializing…', text: '', turns: [] });
    let connected = false;
    function emit(event: AgentEvent) {
      if (current.current !== session) return;
      if (event.kind === 'failed' || (event.kind === 'turn' && event.turn === active.current && event.event.kind === 'finish')) {
        active.current = null;
      }
      if (event.kind === 'config') latest.current = event.config;
      if (event.kind === 'ready') {
        connected = true;
        onReady();
      }
      if (event.kind === 'failed' && resume && !connected) disconnect();
      const now = performance.now();
      setView(prev => prev && update(prev, event, now));
      if (event.kind === 'ready' && !resume && latest.current) {
        const desired = settings?.model_defaults?.[simulate ? 'mock' : 'agy'];
        const initial = latest.current;
        if (desired) void modify(session, change => applyPreference(initial, desired, change),
          'Could not apply the saved default. Check the current model and effort.', desired);
      }
    }
    try {
      await previous?.close();
      await invoke('validate_directory', { directory });
      if (current.current !== session) return;
      if (!settings) throw new Error('Could not load proxy preferences. Fix Settings or restart Cap before starting a session.');
      await session.start(directory, settings, resume);
      if (current.current !== session) await session.close();
    } catch (error) {
      if (current.current !== session) return;
      current.current = null;
      const message = typeof error === 'string' ? error : error instanceof Error ? error.message : 'Could not start the session.';
      setView({ status: 'Disconnected', error: message, text: '', turns: [] });
    }
  }

  function load(entry: SessionEntry) {
    const session = current.current;
    if (!session?.load || !view?.entries || view.loading || view.status === 'Disconnected') return;
    setView({ ...view, loading: entry.id, title: entry.title?.trim(), error: undefined });
    session.load(entry.id).catch(() => {
      if (current.current !== session) return;
      setView(prev => prev && update(prev, { kind: 'failed', message: 'Could not contact the agent. Reconnect to try again.' }, 0));
    });
  }

  async function modify(session: AgentSession, run: (change: AgentSession['configure']) => Promise<unknown>, message: string, desired?: ModelDefault) {
    changing.current = true;
    setView(prev => prev && { ...prev, configuring: true, configError: undefined, failedDefault: undefined });
    let configError: string | undefined;
    try {
      await run(async (id, value) => {
        const before = latest.current;
        const response = await session.configure(id, value);
        if (current.current !== session) throw new Error('Session closed.');
        // Startup notifications can repeat the pre-request selection while the change is in flight.
        const notified = latest.current;
        if (before === notified || (before && notified &&
          before.model.currentValue === notified.model.currentValue &&
          before.effort?.currentValue === notified.effort?.currentValue)) {
          latest.current = response;
        }
        const config = latest.current;
        if (!config) throw new Error('Configuration unavailable.');
        setView(prev => prev && { ...prev, config });
        return config;
      });
    } catch {
      if (!desired || !matchesDefault(latest.current, desired)) configError = message;
    } finally {
      if (current.current === session) {
        changing.current = false;
        setView(prev => prev && { ...prev, configuring: false, configError, failedDefault: configError ? desired : undefined });
      }
    }
  }

  function configure(id: string, value: string) {
    const session = current.current;
    if (!session || active.current !== null || changing.current || view?.status !== 'Ready') return;
    void modify(session, change => change(id, value), 'Could not change the session configuration.');
  }

  function dismissError() {
    setView(prev => prev && { ...prev, configError: undefined, failedDefault: undefined });
  }

  function prompt(text: string) {
    const session = current.current;
    if (!session || changing.current || active.current !== null || view?.status !== 'Ready' || !text.trim()) return false;
    const turn = view.turns.length;
    active.current = turn;
    const entry: Turn = { prompt: text, sentAt: performance.now(), blocks: [], status: 'running' };
    setView(prev => prev && { ...prev, status: 'Working…', turns: [...prev.turns, entry] });
    session.prompt(turn, text).catch(() => {
      if (current.current !== session || active.current !== turn) return;
      active.current = null;
      const now = performance.now();
      setView(prev => prev && update(prev, { kind: 'turn', turn, event: {
        kind: 'finish', result: 'failed', message: 'Could not submit this prompt. It was not retried.',
      } }, now));
    });
    return true;
  }

  function stop() {
    const session = current.current;
    const turn = active.current;
    if (!session || turn === null || view?.status !== 'Working…') return;
    setView(prev => prev && { ...prev, status: 'Stopping…' });
    session.stop(turn).catch(() => {
      if (current.current !== session || active.current !== turn) return;
      const now = performance.now();
      setView(prev => prev && update({ ...prev, status: 'Working…' }, { kind: 'turn', turn, event: {
        kind: 'notice', message: 'Could not send the stop request. Try again.',
      } }, now));
    });
  }

  async function choose(key: number, option: string) {
    const session = current.current;
    if (!session || view?.status !== 'Working…') throw new Error('Session unavailable.');
    await session.choose(key, option);
  }

  const controls = import.meta.env.DEV && mock ? {
    ...simulation,
    select(value: Simulation) {
      selected.current = value;
      setSimulation(value);
      rememberSimulation(value);
    },
    run: () => prompt(scenarios[simulation.sample][0]),
  } : undefined;
  return { view, start, load, disconnect, choose, prompt, stop, controls, configure, dismissError };
}
