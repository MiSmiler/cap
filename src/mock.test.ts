import { expect, test, vi } from 'vitest';
import type { AgentEvent } from './agent';
import { createMock, samples } from './mock';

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
