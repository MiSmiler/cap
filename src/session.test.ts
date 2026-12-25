import { expect, test } from 'vitest';
import { applyEvent, type SessionEvent, type Turn } from './session';

function replay(...events: SessionEvent[]) {
  return events.reduce<Turn>((turn, event, index) => applyEvent(turn, event, index * 500), { prompt: 'Review', blocks: [], status: 'running', sentAt: 0 });
}

test('preserves chunk boundaries without merging across activity', () => {
  const turn = replay(
    { kind: 'thought', text: 'Plan', messageId: '1' },
    { kind: 'text', text: 'Read `src/', messageId: '1' },
    { kind: 'text', text: 'main.rs`', messageId: '1' },
    { kind: 'tool', id: 'a', title: 'Read', status: 'running' },
    { kind: 'update', id: 'a', changes: { detail: 'src/main.rs' } },
    { kind: 'text', text: 'After', messageId: '1' },
    { kind: 'update', id: 'a', changes: { status: 'done' } },
  );
  expect(turn.blocks).toMatchObject([
    { kind: 'thought', text: 'Plan' }, { kind: 'text', text: 'Read `src/main.rs`' },
    { kind: 'tool', title: 'Read', detail: 'src/main.rs', status: 'done', startedAt: 1500, endedAt: 3000 },
    { kind: 'text', text: 'After' },
  ]);
});

test('stopping freezes partial output and does not affect a later turn', () => {
  const stopped = replay(
    { kind: 'text', text: 'Partial' },
    { kind: 'tool', id: 'a', title: 'Read', status: 'running' },
    { kind: 'finish', result: 'stopped' },
  );
  expect(applyEvent(stopped, { kind: 'text', text: 'Late' }, 1500)).toBe(stopped);
  expect(stopped).toMatchObject({ sentAt: 0, finishedAt: 1000 });
  expect(stopped.blocks[1]).toMatchObject({ status: 'stopped', endedAt: 1000 });
  expect(replay({ kind: 'text', text: 'New' }).blocks).toHaveLength(1);
});

test('an interruption is not proof that a tool failed', () => {
  const interrupted = replay(
    { kind: 'tool', id: 'a', title: 'Read', status: 'running' },
    { kind: 'finish', result: 'interrupted' },
  );
  expect(interrupted.blocks[0]).toMatchObject({ status: 'unknown', endedAt: 500 });
});
