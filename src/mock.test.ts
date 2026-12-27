import { expect, test, vi } from 'vitest';
import type { AgentEvent } from './agent';
import { createMock, samples } from './mock';
import { permissionCases } from './mockTools';
import { applyEvent, type Turn } from './session';

test('model changes replace effort options and invalid choices are rejected', async () => {
  const mock = createMock(() => {}, () => ({ sample: 'Showcase', speed: 'Instant' }));
  const reasoner = await mock.configure!('model', '2');
  expect(reasoner.effort?.options.map(item => item.value)).toEqual(['High', 'Max']);
  await expect(mock.configure!('effort', 'Medium')).rejects.toThrow();
  expect((await mock.configure!('effort', 'Max')).effort?.currentValue).toBe('Max');
  expect((await mock.configure!('model', '3')).effort).toBeUndefined();
});

test.each(samples)('%s reaches the expected boundary without waiting', async sample => {
  const events: AgentEvent[] = [];
  const mock = createMock(event => events.push(event), () => ({ sample, speed: 'Instant' }));
  await mock.prompt(0, 'test');
  const last = events.at(-1);
  if (sample === 'Disconnected') return expect(last?.kind).toBe('failed');
  if (sample === 'Permission') {
    if (last?.kind !== 'turn' || last.event.kind !== 'permission') throw new Error('Expected approval.');
    await mock.choose(last.event.key, 'deny');
    await expect(mock.choose(last.event.key, 'allow')).rejects.toThrow();
  }
  expect(events.at(-1)).toMatchObject({ kind: 'turn', event: { kind: 'finish', result: 'done' } });
});

test('the gallery completes without approval and keeps distinct entries', async () => {
  let turn: Turn = { prompt: '', status: 'running', blocks: [] };
  const mock = createMock(event => {
    if (event.kind === 'turn') turn = applyEvent(turn, event.event, 1);
  }, () => ({ sample: 'Tool Calls', speed: 'Instant' }));
  await mock.prompt(1, 'test');
  expect(turn.status).toBe('done');
  const tools = turn.blocks.filter(item => item.kind === 'tool');
  expect(tools.length).toBeGreaterThan(10);
  expect(new Set(tools.map(tool => tool.status))).toEqual(new Set(['done', 'failed', 'unknown', 'stopped']));
});

test('All pauses for each choice and a rejection stops only that tool', async () => {
  const events: AgentEvent[] = [];
  const mock = createMock(event => events.push(event), () => ({ sample: 'Permission', permissionCase: 'All', speed: 'Instant' }));
  await mock.prompt(1, 'test');
  for (const id of permissionCases.filter(name => name !== 'All')) {
    const last = events.at(-1);
    if (last?.kind !== 'turn' || last.event.kind !== 'permission') throw new Error('Expected approval.');
    expect(last.event.id).toBe(id);
    await mock.choose(last.event.key, 'deny');
    expect(events.at(-2)).toMatchObject({ event: { kind: 'update', id, changes: { status: 'stopped' } } });
  }
  expect(events.at(-1)).toMatchObject({ event: { kind: 'finish' } });
});

test('stopping a normal simulation cancels the next step', async () => {
  vi.useFakeTimers();
  try {
    const events: AgentEvent[] = [];
    const mock = createMock(event => events.push(event), () => ({ sample: 'Long Running', speed: 'Normal' }));
    await mock.prompt(0, 'test');
    await mock.stop(0);
    vi.runAllTimers();
    expect(events.at(-1)).toMatchObject({ event: { result: 'stopped' } });
  } finally { vi.useRealTimers(); }
});
