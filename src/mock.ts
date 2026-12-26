import { invoke } from '@tauri-apps/api/core';
import type { ModelConfig } from './config';
import type { AgentEvent, AgentSession } from './agent';
import type { SessionEvent } from './session';

export const scenarios = {
  Showcase: ['请用中文分析 Cap 的会话启动流程，给出代码和测试建议。', 'Review typography, paths, code, tables, links and tools in one response.'],
  'Long Read': ['写一份关于流式阅读体验的设计评审。', 'Scroll up during streaming, return to the bottom and resize the window.'],
  'Tool Calls': ['Update the settings loader and run its tests.', 'Expand a series of reads, edits and test results.'],
  Permission: ['Run the demo command.', 'Approve or reject a command, or switch tabs to check approval reminders.'],
  'Long Running': ['Check every workspace package.', 'Use Normal to stop a long task or leave it running in another tab.'],
  'Tool Failure': ['Check the Rust project.', 'A failed tool should not prevent a normal answer or another turn.'],
  Disconnected: ['Inspect the project dependencies.', 'Lose the connection mid-turn. Check the partial answer and reset to reconnect.'],
} as const;
export type Sample = keyof typeof scenarios;
export const samples = Object.keys(scenarios) as Sample[];
export type Simulation = { sample: Sample; speed: 'Instant' | 'Normal' };
export let lastSimulation: Simulation = { sample: 'Showcase', speed: 'Instant' };
export function rememberSimulation(value: Simulation) { lastSimulation = value; }

const review = `# 从启动器到第一条消息

Cap 把 **选择目录** 和 **启动 Agent** 分开。输入框可以先接收草稿，只有会话进入 *Ready* 后才允许发送。

## 1. 启动路径

1. 在 [启动器](<D:/Work/示例 项目/src/Launcher.tsx#L42>) 选择工作目录。
2. 创建会话，等待 Agent 确认。
   - 新建：读取默认配置。
   - 恢复：重放已有消息，不重新执行工具。

| 阶段 | 负责人 | 失败时的行为 |
| :--- | :--- | :--- |
| 目录选择 | WebView | 保留输入 |
| 路径校验 | Rust | 返回可读的错误 |
| 初始化 | ACP Client | 保留草稿，允许重试 |

### 路径校验

例如，配置文件位于 \`D:\\Work\\示例 项目\\配置\\启动参数.toml\`，空格也是路径的一部分。

\`\`\`rust
use std::path::Path;

fn is_working_directory(path: &Path) -> bool {
    path.is_absolute() && path.is_dir()
}
\`\`\`

> 校验和使用不是原子操作。即使校验通过，目录也可能在启动前被移动。

## 2. 输入与发送

\`\`\`typescript
const canSend = status === 'Ready' && draft.trim().length > 0;
\`\`\`

不要用 ~~清空草稿~~ 来表示连接成功。只有接受发送请求后才清空输入框。

---

### 建议的回归检查

- [x] 中文路径和空格保持原样
- [x] 两个 Tab 的草稿互不影响
- [ ] 在启动过程中删除目录，检查报错与重试

路径语义可查阅 [Rust Path 文档](https://doc.rust-lang.org/std/path/struct.Path.html)。`;

const chapters = [
  ['稳定的阅读位置', '当你停下来阅读一句话，文字也应该留在那里。用 Normal 播放，向上滚动两屏，再等待后续段落到达。'],
  ['片段与段落', '一个单词可能被拆开，Markdown 链接也可能在多次更新后才完整。展示时可以临时补齐，复制时必须保留原文。'],
  ['正文与过程', '工具卡应当出现在调用发生的位置。只关心结论时可以略过，排查问题时则能展开查看。'],
  ['窄窗口', '正文自然换行，代码与表格独立横向滚动。调整窗口宽度时，输入框和状态栏不应该跟随代码右移。'],
  ['后台生成', '切换到另一个项目，等待原会话生成更多内容。返回后，阅读位置与输入选区都应保留。'],
  ['回到最新', '点击向下箭头，确认能看到最后一行。只有明确回到底部之后，才恢复自动跟随。'],
];
const longRead = '# 流式阅读的六个观察点\n\n' + chapters.map(([title, body], i) => `## ${i + 1}. ${title}

${body}

| 事件 | 来源 | 会话 | 预期阅读行为 | 观察目标 |
| --- | --- | --- | --- | --- |
| message_chunk_${i} | agent_session_stream | workspace_preview_${i} | preserve_viewport_anchor | ${title} |

\`\`\`typescript
const readingPosition = await workspace.sessions.get('workspace_preview_${i}').transcript.measureVisibleRange({ preserveSelection: true, followLatest: false });
\`\`\``).join('\n\n');

type Step = SessionEvent | { kind: 'disconnect' };
let nextKey = 0;
function* timeline(sample: Sample): Generator<Step> {
  function* tool(id: string, title: string, detail: string, failed = false): Generator<Step> {
    yield { kind: 'tool', id, title, status: 'running' };
    yield { kind: 'update', id, changes: { status: failed ? 'failed' : 'done', detail } };
  }
  switch (sample) {
    case 'Showcase':
      yield { kind: 'thought', text: '先检查启动器和会话控制器之间的调用顺序，再对照目录校验逻辑。' };
      yield { kind: 'text', text: '我先看一下启动入口。' };
      yield* tool('read', 'Read src/main.tsx', 'function connect(resume: boolean) {\n  ...\n}');
      yield* tool('search', 'Find directory checks', 'src-tauri/src/main.rs: validate_directory');
      yield { kind: 'text', text: review };
      break;
    case 'Long Read': yield { kind: 'text', text: longRead }; break;
    case 'Tool Calls':
      yield { kind: 'thought', text: 'Check the existing fallback before editing the loader.' };
      yield* tool('read', 'Read src/settings.ts', 'export const load = () => JSON.parse(localStorage.settings);');
      yield { kind: 'text', text: 'The loader assumes the key exists. I’ll add a default.' };
      yield* tool('edit', 'Edit src/settings.ts', `- JSON.parse(localStorage.settings)\n+ JSON.parse(localStorage.settings ?? '{}')`);
      yield* tool('test', 'Run pnpm test', Array.from({ length: 18 }, (_, i) => `PASS settings fixture ${i + 1}`).join('\n'));
      yield { kind: 'text', text: 'All 18 settings fixtures passed.' };
      break;
    case 'Permission':
      yield { kind: 'permission', key: ++nextKey, id: 'check', changes: { title: 'Run command', input: 'echo CAP_DEMO' }, options: [
        { optionId: 'deny', kind: 'reject_once', name: 'Reject' }, { optionId: 'allow', kind: 'allow_once', name: 'Allow once' },
      ] };
      return;
    case 'Long Running':
      yield { kind: 'text', text: 'Checking 32 packages in dependency order.' };
      for (let i = 1; i <= 32; i++) yield* tool(String(i), `Check package ${i}`, 'No diagnostics.');
      yield { kind: 'text', text: 'All packages passed.' };
      break;
    case 'Tool Failure':
      yield* tool('check', 'Run cargo check', 'Could not find Cargo.toml in the selected directory.', true);
      yield { kind: 'text', text: 'The workspace root has no manifest. Try `cargo check --manifest-path src-tauri/Cargo.toml`.' };
      break;
    case 'Disconnected':
      yield { kind: 'text', text: 'I found a lockfile. Let me check the dependency tree.' };
      yield { kind: 'tool', id: 'tree', title: 'Run cargo tree', status: 'running' };
      yield { kind: 'disconnect' };
      return;
  }
  yield { kind: 'finish', result: 'done' };
}

function* stream(sample: Sample, instant: boolean): Generator<Step> {
  for (const step of timeline(sample)) {
    if (!instant && (step.kind === 'text' || step.kind === 'thought')) {
      const chars = Array.from(step.text);
      for (let i = 0; i < chars.length; i += 5) yield { ...step, text: chars.slice(i, i + 5).join('') };
    } else yield step;
  }
}

const models = [
  ['Mock Flash', 'Medium', ['Low', 'Medium', 'High']],
  ['Mock Pro', 'High', ['Low', 'Medium', 'High', 'Max']],
  ['Mock Reasoner', 'High', ['High', 'Max']],
  ['Mock Lite', '', []],
  ['Mock Experimental Extended Reasoning Model', 'Medium', ['Medium', 'High']],
] as const;

function mockConfig(index: number): ModelConfig {
  const [, currentValue, levels] = models[index];
  return {
    model: { id: 'model', currentValue: String(index), options: models.map(([name], i) => ({ value: String(i), name })) },
    effort: levels.length ? { id: 'effort', currentValue, options: levels.map(name => ({ name, value: name })) } : undefined,
  };
}

export function createMock(emit: (event: AgentEvent) => void, settings: () => Simulation): AgentSession {
  let config = mockConfig(0);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: { key: number; turn: number } | undefined;
  function clear() { clearTimeout(timer); pending = undefined; }
  function send(turn: number, event: SessionEvent) { emit({ kind: 'turn', turn, event }); }
  return {
    async start(_, preferences) {
      if (preferences.use_proxy && preferences.check_proxy) await invoke('check_proxy', { settings: preferences });
      emit({ kind: 'config', config });
      emit({ kind: 'ready', id: 'mock' });
    },
    async configure(id, value) {
      if (settings().speed === 'Normal') await new Promise(resolve => setTimeout(resolve, 500));
      const selector = id === config.model.id ? config.model : config.effort;
      if (selector?.id !== id || !selector.options.some(item => item.value === value)) throw new Error('Invalid mock option.');
      config = id === config.model.id ? mockConfig(Number(value)) : { ...config, effort: { ...selector, currentValue: value } };
      return config;
    },
    async prompt(turn) {
      const { sample, speed } = settings();
      const instant = speed === 'Instant';
      const events = stream(sample, instant);
      function next() {
        for (;;) {
          const step = events.next().value;
          if (!step) return;
          if (step.kind === 'disconnect') return emit({ kind: 'failed', message: 'Mock agent disconnected.' });
          send(turn, step);
          if (step.kind === 'permission') { pending = { key: step.key, turn }; return; }
          if (step.kind === 'finish') return;
          if (!instant) { timer = setTimeout(next, step.kind === 'text' || step.kind === 'thought' ? 42 : 450); return; }
        }
      }
      next();
    },
    async stop(turn) { clear(); send(turn, { kind: 'finish', result: 'stopped' }); },
    async choose(key, option) {
      if (pending?.key !== key) throw new Error('Approval is no longer available.');
      const { turn } = pending;
      pending = undefined;
      send(turn, { kind: 'resolved', key, option });
      send(turn, { kind: 'update', id: 'check', changes: { status: option === 'allow' ? 'done' : 'failed' } });
      send(turn, { kind: 'finish', result: 'done' });
    },
    async close() { clear(); },
  };
}
