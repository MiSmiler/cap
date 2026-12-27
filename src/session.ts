export type Permission = { key: number; options: { optionId: string; name: string; kind: string }[] };
export type Tool = {
  permission?: Permission;
  decision?: string;
  kind: 'tool';
  id: string;
  title: string;
  status: 'running' | 'done' | 'failed' | 'stopped' | 'unknown';
  detail?: string;
  input?: string;
  output?: string;
};

type Chunk = { text: string; messageId?: string };
type Text = Chunk & { kind: 'text' };
type Thought = Chunk & { kind: 'thought' };
type Timing = { startedAt: number; endedAt?: number };
export type Block = Text | ((Tool | Thought) & Timing);
export type SessionEvent = Tool | Text | Thought | { kind: 'update'; id: string; changes: Partial<Omit<Tool, 'id' | 'kind'>> }
  | ({ kind: 'permission'; id: string; changes: Partial<Pick<Tool, 'title' | 'input' | 'detail' | 'status'>> } & Permission)
  | { kind: 'resolved'; key: number; option: string | null }
  | { kind: 'notice'; message: string }
  | { kind: 'finish'; result: 'done' | 'stopped' | 'interrupted' | 'failed'; message?: string | null };
export type Turn = {
  prompt: string;
  blocks: Block[];
  status: 'running' | 'done' | 'stopped' | 'interrupted' | 'failed';
  notice?: string;
  sentAt?: number;
  finishedAt?: number;
};

export type HistoryItem = { kind: 'user'; text: string; messageId?: string | null }
  | { kind: 'agent'; event: Extract<SessionEvent, { kind: 'text' | 'thought' | 'update' }> };

// ACP replay does not supply local clocks or reopen old permissions.
export function replay(items: HistoryItem[]): Turn[] {
  const turns: Turn[] = [];
  let current: Turn | undefined;
  let userId: string | null | undefined;
  function finish() {
    if (!current) return;
    const completed = applyEvent(current, { kind: 'finish', result: 'done' }, 0);
    turns.push({ ...completed, finishedAt: undefined });
  }
  for (const item of items) {
    if (item.kind === 'user') {
      if (!current || current.blocks.length || item.messageId !== userId) {
        finish();
        current = { prompt: '', blocks: [], status: 'running' };
      }
      current.prompt += item.text;
      userId = item.messageId;
    } else {
      current = applyEvent(current ?? { prompt: '', blocks: [], status: 'running' }, item.event, 0);
    }
  }
  finish();
  return turns;
}

export function applyEvent(turn: Turn, event: SessionEvent, now: number): Turn {
  if (turn.status !== 'running') return turn;
  if (event.kind === 'notice') return { ...turn, notice: event.message };
  const blocks = turn.blocks.slice();
  if (event.kind === 'resolved') {
    return { ...turn, blocks: blocks.map(block => {
      if (block.kind !== 'tool' || block.permission?.key !== event.key) return block;
      const selected = block.permission.options.find(item => item.optionId === event.option);
      return { ...block, permission: undefined, decision: selected ? `Selected: ${selected.name}` : 'Permission cancelled' };
    }) };
  }
  // ACP has no thought-end event. Measure until the next distinct activity or turn end.
  const last = blocks.at(-1);
  if (last?.kind === 'thought' && last.endedAt === undefined &&
      (event.kind !== 'thought' || event.messageId !== last.messageId)) {
    blocks[blocks.length - 1] = { ...last, endedAt: now };
  }
  if (event.kind === 'finish') {
    return {
      ...turn, status: event.result, finishedAt: now,
      notice: [turn.notice, event.message].filter(Boolean).join(' ') || undefined,
      blocks: blocks.map(block => {
        if (block.kind !== 'tool') return block;
        if (block.status !== 'running') return { ...block, permission: undefined };
        return { ...block, permission: undefined, endedAt: now, status: event.result === 'stopped' ? 'stopped' : 'unknown' };
      }),
    };
  }
  if (event.kind === 'permission') {
    return applyEvent(turn, { kind: 'update', id: event.id, changes: {
      ...event.changes, permission: { key: event.key, options: event.options }, decision: undefined,
    } }, now);
  }
  if (event.kind === 'update' || event.kind === 'tool') {
    const index = blocks.findIndex(block => block.kind === 'tool' && block.id === event.id);
    const tool = blocks[index];
    const changes = event.kind === 'update' ? event.changes : event;
    if (tool?.kind === 'tool') {
      const updated = { ...tool, ...changes };
      if (updated.status === 'done' || updated.status === 'failed') updated.permission = undefined;
      updated.endedAt = updated.status === 'running' ? undefined : tool.endedAt ?? now;
      blocks[index] = updated;
    } else {
      blocks.push({ kind: 'tool', id: event.id, title: 'Tool call', status: 'running', ...changes,
        startedAt: now, endedAt: changes.status && changes.status !== 'running' ? now : undefined });
    }
  } else {
    if (last?.kind === event.kind && last.messageId === event.messageId &&
        (last.kind !== 'thought' || last.endedAt === undefined)) {
      blocks[blocks.length - 1] = { ...last, text: last.text + event.text };
    } else {
      blocks.push(event.kind === 'thought' ? { ...event, startedAt: now } : event);
    }
  }
  return { ...turn, blocks };
}
