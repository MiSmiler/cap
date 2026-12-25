export type Tool = {
  kind: 'tool';
  id: string;
  title: string;
  status: 'running' | 'done' | 'failed' | 'stopped' | 'unknown';
  detail?: string;
};

type Text = ({ kind: 'text' } | { kind: 'thought' }) & { text: string; messageId?: string };
export type Block = (Tool & { startedAt: number; endedAt?: number }) | Text;
export type SessionEvent = Tool | Text | { kind: 'update'; id: string; changes: Partial<Omit<Tool, 'id' | 'kind'>> }
  | { kind: 'finish'; result: 'done' | 'stopped' | 'interrupted' };
export type Turn = {
  prompt: string;
  blocks: Block[];
  status: 'running' | 'done' | 'stopped' | 'interrupted';
  sentAt: number;
  finishedAt?: number;
};

export function applyEvent(turn: Turn, event: SessionEvent, now: number): Turn {
  if (turn.status !== 'running') return turn;
  const blocks = turn.blocks.slice();
  if (event.kind === 'finish') {
    return {
      ...turn, status: event.result, finishedAt: now,
      blocks: blocks.map(block => block.kind === 'tool' && block.status === 'running'
        ? { ...block, endedAt: now, status: event.result === 'stopped' ? 'stopped' : 'unknown' } : block),
    };
  }
  if (event.kind === 'update') {
    const index = blocks.findIndex(block => block.kind === 'tool' && block.id === event.id);
    const tool = blocks[index];
    if (tool?.kind !== 'tool') return turn;
    const updated = { ...tool, ...event.changes };
    updated.endedAt = updated.status === 'running' ? undefined : tool.endedAt ?? now;
    blocks[index] = updated;
  } else if (event.kind === 'tool') {
    blocks.push({ ...event, startedAt: now, endedAt: event.status === 'running' ? undefined : now });
  } else {
    const last = blocks.at(-1);
    if (last?.kind === event.kind && last.messageId === event.messageId) {
      blocks[blocks.length - 1] = { ...last, text: last.text + event.text };
    } else {
      blocks.push(event);
    }
  }
  return { ...turn, blocks };
}
