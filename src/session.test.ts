import { expect, test } from 'vitest';
import { applyEvent, replay as restore, type SessionEvent, type Turn } from './session';

test('history reconstructs exchanges and tool updates without live clocks or pending actions', () => {
  const turns = restore([
    { kind: 'user', text: 'Re', messageId: '1' }, { kind: 'user', text: 'view', messageId: '1' },
    { kind: 'agent', event: { kind: 'thought', text: 'Plan' } },
    { kind: 'agent', event: { kind: 'update', id: 'a', changes: { title: 'Read' } } },
    { kind: 'agent', event: { kind: 'update', id: 'a', changes: { status: 'done' } } },
    { kind: 'agent', event: { kind: 'text', text: 'OK' } },
    { kind: 'user', text: 'Again' },
    { kind: 'agent', event: { kind: 'update', id: 'b', changes: { title: 'Run' } } },
  ]);
  expect(turns).toMatchObject([
    { prompt: 'Review', status: 'done', blocks: [{ kind: 'thought' }, { title: 'Read', status: 'done' }, { text: 'OK' }] },
    { prompt: 'Again', status: 'done', blocks: [{ title: 'Run', status: 'unknown' }] },
  ]);
  expect(turns[0].sentAt).toBeUndefined();
  expect(turns[0].finishedAt).toBeUndefined();
  expect(restore([])).toEqual([]);
});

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

test('thinking starts on its first chunk, continues across chunks and stops at the next message', () => {
  const first = { kind: 'thought', text: 'Plan', messageId: 'a' } as const;
  const partial = replay({ kind: 'text', text: 'Start' }, first, { ...first, text: ' ahead' });
  expect(partial.blocks[1]).toMatchObject({ text: 'Plan ahead', startedAt: 500 });
  const next = applyEvent(partial, { ...first, messageId: 'b' }, 1600);
  const reply = applyEvent(next, { kind: 'text', text: 'OK' }, 2000);
  expect(partial.blocks[1]).not.toHaveProperty('endedAt');
  expect(reply.blocks.slice(1, 3)).toMatchObject([
    { startedAt: 500, endedAt: 1600 }, { startedAt: 1600, endedAt: 2000 },
  ]);
});

test('an update to an earlier tool separates successive thinking intervals', () => {
  const thought = { kind: 'thought', text: 'Check' } as const;
  const turn = replay({ kind: 'tool', id: 'a', title: 'Read', status: 'running' }, thought,
    { kind: 'update', id: 'a', changes: { status: 'done' } }, thought, { ...permission, id: 'b' });
  expect(turn.blocks.slice(1)).toMatchObject([
    { startedAt: 500, endedAt: 1000 }, { startedAt: 1500, endedAt: 2000 }, { id: 'b', permission: { key: 1 } },
  ]);
});

test.each(['done', 'failed', 'stopped', 'interrupted'] as const)('freezes thinking when a turn ends: %s', result => {
  const turn = replay({ kind: 'thought', text: 'Plan' }, { kind: 'finish', result });
  expect(turn.blocks[0]).toMatchObject({ startedAt: 0, endedAt: 500 });
});

test('merges partial tool updates by id, retaining omitted input and timing', () => {
  const turn = replay(
    { kind: 'update', id: 'a', changes: { title: 'Read', input: 'marker.txt' } },
    { kind: 'update', id: 'b', changes: { title: 'Read' } },
    { kind: 'update', id: 'a', changes: { status: 'done' } },
    { kind: 'update', id: 'a', changes: { output: 'marker' } },
    { kind: 'finish', result: 'done' },
  );
  expect(turn.blocks).toMatchObject([
    { kind: 'tool', id: 'a', input: 'marker.txt', output: 'marker', startedAt: 0, endedAt: 1000, status: 'done' },
    { kind: 'tool', id: 'b', startedAt: 500, endedAt: 2000, status: 'unknown' },
  ]);
});

test('keeps separate messages and permission notices after a prompt error', () => {
  const turn = replay(
    { kind: 'text', messageId: 'a', text: 'One' },
    { kind: 'text', messageId: 'b', text: 'Two' },
    { kind: 'notice', message: 'Permission cancelled.' },
    { kind: 'finish', result: 'failed', message: 'Request failed.' },
  );
  expect(turn.blocks).toHaveLength(2);
  expect(turn.notice).toBe('Permission cancelled. Request failed.');
  expect(turn.status).toBe('failed');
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

const permission: Extract<SessionEvent, { kind: 'permission' }> = {
  kind: 'permission', key: 1, id: 'a', changes: { input: 'marker.txt' },
  options: [{ name: 'No', optionId: 'reject', kind: 'reject_once' }],
};

test('a permission can precede the tool and choosing it does not finish the tool or turn', () => {
  const turn = replay(permission, { kind: 'update', id: 'a', changes: { title: 'Read' } },
    { kind: 'resolved', key: 1, option: 'reject' });
  expect(turn.status).toBe('running');
  expect(turn.blocks).toMatchObject([{ kind: 'tool', title: 'Read', input: 'marker.txt', status: 'running',
    decision: 'Selected: No', permission: undefined }]);
});

test('a stale resolution cannot remove a replacement and interruption disables all choices', () => {
  const turn = replay(permission, { ...permission, key: 2 }, { kind: 'resolved', key: 1, option: null });
  expect(turn.blocks[0]).toMatchObject({ permission: { key: 2 } });
  expect(applyEvent(turn, { kind: 'finish', result: 'interrupted' }, 2000).blocks[0])
    .toMatchObject({ permission: undefined, status: 'unknown' });
});

test('an interruption is not proof that a tool failed', () => {
  const interrupted = replay(
    { kind: 'tool', id: 'a', title: 'Read', status: 'running' },
    { kind: 'finish', result: 'interrupted' },
  );
  expect(interrupted.blocks[0]).toMatchObject({ status: 'unknown', endedAt: 500 });
});
