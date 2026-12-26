import { expect, test } from 'vitest';
import { update, type AgentView } from './agent';

test('disconnect interrupts a live turn and ignores late output', () => {
  const running: AgentView = { status: 'Working…', text: '', turns: [
    { prompt: 'test', status: 'running', blocks: [], sentAt: 0 },
  ] };
  const lost = update(running, { kind: 'failed', message: 'Disconnected' }, 1);
  expect(lost.status).toBe('Disconnected');
  expect(lost.turns[0].status).toBe('interrupted');
  expect(update(lost, { kind: 'turn', turn: 0, event: { kind: 'finish', result: 'done' } }, 2)).toBe(lost);
});
