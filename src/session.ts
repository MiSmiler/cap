export type Tool = {
  kind: 'tool';
  id: string;
  title: string;
  status: 'running' | 'done' | 'failed' | 'stopped' | 'unknown';
  detail?: string;
  input?: string;
  output?: string;
};

type Text = ({ kind: 'text' } | { kind: 'thought' }) & { text: string; messageId?: string };
export type Block = (Tool & { startedAt: number; endedAt?: number }) | Text;
export type SessionEvent = Tool | Text | { kind: 'update'; id: string; changes: Partial<Omit<Tool, 'id' | 'kind'>> }
  | { kind: 'notice'; message: string }
  | { kind: 'finish'; result: 'done' | 'stopped' | 'interrupted' | 'failed'; message?: string | null };
export type Turn = {
  prompt: string;
  blocks: Block[];
  status: 'running' | 'done' | 'stopped' | 'interrupted' | 'failed';
  notice?: string;
  sentAt: number;
  finishedAt?: number;
};

export function applyEvent(turn: Turn, event: SessionEvent, now: number): Turn {
  if (turn.status !== 'running') return turn;
  if (event.kind === 'notice') return { ...turn, notice: event.message };
  const blocks = turn.blocks.slice();
  if (event.kind === 'finish') {
    return {
      ...turn, status: event.result, finishedAt: now,
      notice: [turn.notice, event.message].filter(Boolean).join(' ') || undefined,
      blocks: blocks.map(block => block.kind === 'tool' && block.status === 'running'
        ? { ...block, endedAt: now, status: event.result === 'stopped' ? 'stopped' : 'unknown' } : block),
    };
  }
  if (event.kind === 'update' || event.kind === 'tool') {
    const index = blocks.findIndex(block => block.kind === 'tool' && block.id === event.id);
    const tool = blocks[index];
    const changes = event.kind === 'update' ? event.changes : event;
    if (tool?.kind === 'tool') {
      const updated = { ...tool, ...changes };
      updated.endedAt = updated.status === 'running' ? undefined : tool.endedAt ?? now;
      blocks[index] = updated;
    } else {
      blocks.push({ kind: 'tool', id: event.id, title: 'Tool call', status: 'running', ...changes,
        startedAt: now, endedAt: changes.status && changes.status !== 'running' ? now : undefined });
    }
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
