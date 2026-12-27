// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { useAgent, type AgentEvent } from './agent';
import type { AcpOption } from './config';
import type { Preferences } from './Settings';

vi.mock('@tauri-apps/api/core', () => {
  let nextId = 0;
  return { invoke: vi.fn(), Channel: class { id = ++nextId; } };
});

const call = vi.mocked(invoke);
const cancel = vi.fn<() => Promise<void>>();
const configure = vi.fn<() => Promise<AcpOption[]>>();
beforeEach(() => {
  cancel.mockReset().mockResolvedValue(undefined);
  configure.mockReset();
  call.mockReset().mockImplementation(async command => {
    if (command === 'cancel_prompt') return cancel();
    if (command === 'configure_session') return configure();
  });
});
afterEach(cleanup);

function preferences(): Preferences {
  return {
    theme: 'system', font_size: 16, use_proxy: false, check_proxy: false, proxy_url: '',
    model_defaults: { agy: { model: 'saved' }, mock: { model: '1' } },
  };
}

function options(currentValue: string): AcpOption[] {
  return [{ id: 'model', category: 'model', type: 'select', currentValue,
    options: ['initial', 'saved', 'temporary'].map(value => ({ value, name: value })) }];
}

type Events = { id: number; onmessage(event: AgentEvent | { kind: 'options'; options: AcpOption[] }): void };

function page() {
  const { result, unmount } = renderHook(useAgent);
  async function start(settings = preferences(), resume = false) {
    const ready = vi.fn();
    await act(() => result.current.start('/project', settings, false, ready, resume));
    const args = call.mock.calls.filter(([command]) => command === 'start_agent').at(-1)![1];
    const { events } = args as { events: Events };
    return { id: events.id, emit: events.onmessage, ready };
  }
  return { result, start, unmount };
}

test.each(['ready', 'failed'] as const)('ignores a late %s after disconnect, even before reconnecting', async kind => {
  const { result, start } = page();
  const old = await start();
  act(() => old.emit({ kind: 'creating' }));
  act(() => result.current.disconnect());
  expect(call).toHaveBeenCalledWith('end_agent', { id: old.id });

  const status = result.current.view?.status;
  act(() => old.emit(kind === 'ready' ? { kind, id: 'old' } : { kind, message: 'Creation failed' }));
  expect(old.ready).not.toHaveBeenCalled();
  expect(result.current.view?.status).toBe(status);
  expect(result.current.view?.error).toBeUndefined();
});

test('a replacement session ignores output from the previous connection', async () => {
  const { result, start } = page();
  const old = await start();
  const next = await start();
  act(() => next.emit({ kind: 'ready', id: 'new' }));
  act(() => {
    old.emit({ kind: 'ready', id: 'old' });
    old.emit({ kind: 'text', text: 'Stale output' });
  });
  expect(old.ready).not.toHaveBeenCalled();
  expect(result.current.view).toMatchObject({ status: 'Ready', sessionId: 'new', text: '' });
});

test('unmounting a Page closes the connection during session creation', async () => {
  const { start, unmount } = page();
  const session = await start();
  act(() => session.emit({ kind: 'creating' }));
  unmount();
  expect(call).toHaveBeenCalledWith('end_agent', { id: session.id });
  const next = page();
  const active = await next.start();
  act(() => active.emit({ kind: 'ready', id: 'active' }));
  act(() => session.emit({ kind: 'ready', id: 'late' }));
  expect(session.ready).not.toHaveBeenCalled();
  expect(next.result.current.view?.sessionId).toBe('active');
});

test('a rejected stop can be retried without unlocking another prompt', async () => {
  const { result, start } = page();
  const session = await start();
  act(() => session.emit({ kind: 'ready', id: 'active' }));
  act(() => { expect(result.current.prompt('First')).toBe(true); });
  cancel.mockRejectedValueOnce(new Error('Could not send'));
  await act(async () => result.current.stop());
  expect(result.current.view?.status).toBe('Working…');
  expect(result.current.view?.turns[0]).toMatchObject({ status: 'running', notice: expect.any(String) });
  expect(result.current.prompt('Second')).toBe(false);
  await act(async () => result.current.stop());
  expect(result.current.view?.status).toBe('Stopping…');
  expect(result.current.view?.turns[0].status).toBe('running');
  act(() => result.current.stop());
  expect(call.mock.calls.filter(([command]) => command === 'cancel_prompt')).toEqual([
    ['cancel_prompt', { id: session.id, turn: 0 }],
    ['cancel_prompt', { id: session.id, turn: 0 }],
  ]);
  expect(result.current.prompt('Second')).toBe(false);
  act(() => session.emit({ kind: 'turn', turn: 0, event: { kind: 'finish', result: 'stopped' } }));
  act(() => { expect(result.current.prompt('Second')).toBe(true); });
});

test('a new ACP session applies its own default only when ready', async () => {
  const { result, start } = page();
  const session = await start();
  act(() => session.emit({ kind: 'options', options: options('initial') }));
  expect(call).not.toHaveBeenCalledWith('configure_session', expect.anything());
  configure.mockResolvedValueOnce(options('saved'));
  await act(async () => session.emit({ kind: 'ready', id: 'new' }));
  expect(call).toHaveBeenCalledWith('configure_session', { id: session.id, configId: 'model', value: 'saved' });
  expect(result.current.view?.config?.model.currentValue).toBe('saved');
});

test('a repeated startup snapshot does not mask a successful model change or skip effort', async () => {
  const { result, start } = page();
  const session = await start({ ...preferences(), model_defaults: { agy: { model: 'saved', effort: 'low' } } });
  const saved = (currentValue: string): AcpOption[] => [...options('saved'), {
    id: 'level', category: 'thought_level', type: 'select', currentValue,
    options: ['low', 'high'].map(value => ({ value, name: value })),
  }];
  configure.mockResolvedValueOnce(saved('high')).mockResolvedValueOnce(saved('low'));
  await act(async () => {
    session.emit({ kind: 'options', options: options('initial') });
    session.emit({ kind: 'ready', id: 'new' });
    session.emit({ kind: 'options', options: options('initial') });
  });
  expect(result.current.view?.config?.effort?.currentValue).toBe('low');
  expect(result.current.view?.configError).toBeUndefined();
});

test('a late confirmation clears only the saved default warning', async () => {
  const { result, start } = page();
  const session = await start();
  configure.mockRejectedValueOnce(new Error('Timeout'));
  await act(async () => {
    session.emit({ kind: 'options', options: options('initial') });
    session.emit({ kind: 'ready', id: 'new' });
  });
  expect(result.current.view?.configError).toBeTruthy();
  act(() => session.emit({ kind: 'options', options: options('saved') }));
  expect(result.current.view?.configError).toBeUndefined();
  configure.mockRejectedValueOnce(new Error('Rejected'));
  await act(async () => result.current.configure('model', 'temporary'));
  act(() => session.emit({ kind: 'options', options: options('saved') }));
  expect(result.current.view?.configError).toBeTruthy();
});

test('a new Mock session uses the Mock default rather than the ACP default', async () => {
  const { result } = page();
  await act(() => result.current.start('/project', preferences(), true, vi.fn()));
  expect(result.current.view?.config?.model.currentValue).toBe('1');
});

test.each([
  { saved: { model: 'saved', effort: 'medium' }, expected: 'medium' },
  { saved: undefined, expected: 'high' },
])('resuming with default $saved ends at $expected effort', async ({ saved, expected }) => {
  const { result, start } = page();
  const session = await start({ ...preferences(), model_defaults: saved && { agy: saved } }, true);
  const loaded = (currentValue: string): AcpOption[] => [...options('saved'), {
    id: 'level', category: 'thought_level', type: 'select', currentValue,
    options: ['medium', 'high'].map(value => ({ value, name: value })),
  }];
  const entry = { id: 'existing' };
  act(() => session.emit({ kind: 'sessions', entries: [entry] }));
  act(() => result.current.load(entry));
  act(() => session.emit({ kind: 'options', options: loaded('high') }));
  expect(configure).not.toHaveBeenCalled();
  configure.mockResolvedValueOnce(loaded('medium'));
  await act(async () => session.emit({ kind: 'ready', id: entry.id }));
  expect(configure).toHaveBeenCalledTimes(saved ? 1 : 0);
  if (saved) expect(call).toHaveBeenCalledWith('configure_session', {
    id: session.id, configId: 'level', value: 'medium',
  });
  expect(result.current.view?.config?.effort?.currentValue).toBe(expected);
  expect(result.current.view?.configError).toBeUndefined();
});

test('a failed change keeps the last confirmed session model without changing defaults', async () => {
  const { result, start } = page();
  const settings = preferences();
  const session = await start(settings);
  await act(async () => {
    session.emit({ kind: 'options', options: options('saved') });
    session.emit({ kind: 'ready', id: 'new' });
  });
  configure.mockResolvedValueOnce(options('temporary'));
  await act(async () => result.current.configure('model', 'temporary'));
  expect(result.current.view?.config?.model.currentValue).toBe('temporary');
  configure.mockRejectedValueOnce(new Error('Rejected'));
  await act(async () => result.current.configure('model', 'initial'));
  expect(result.current.view?.configError).toBeTruthy();
  expect(result.current.view?.config?.model.currentValue).toBe('temporary');
  expect(settings.model_defaults).toEqual(preferences().model_defaults);
  expect(call).not.toHaveBeenCalledWith('save_settings', expect.anything());
});
