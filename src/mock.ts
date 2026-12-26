import { invoke } from '@tauri-apps/api/core';
import type { AgentEvent, AgentSession } from './agent';
import type { SessionEvent } from './session';

export type Simulation = { sample: Sample; speed: 'Instant' | 'Normal' };
export let lastSimulation: Simulation = { sample: 'Project review', speed: 'Instant' };
export function rememberSimulation(value: Simulation) { lastSimulation = value; }

export function createMock(emit: (event: AgentEvent) => void, settings: () => Simulation): AgentSession {
  let playback: ReturnType<typeof play> | undefined;
  return {
    async start(_, settings) {
      if (settings.use_proxy && settings.check_proxy) await invoke('check_proxy', { settings });
      emit({ kind: 'ready', id: 'mock' });
    },
    async prompt(turn) {
      playback = play(settings(), event => emit({ kind: 'turn', turn, event }));
    },
    async stop(turn) {
      playback?.stop();
      emit({ kind: 'turn', turn, event: { kind: 'finish', result: 'stopped' } });
    },
    async choose(key, option) { playback?.choose(key, option); },
    async close() { playback?.stop(); },
  };
}

export const samples = ['Project review', 'Paths & links', 'Long read', 'Interrupted', 'Permission', 'Expiry', 'Disconnect'] as const;
export type Sample = typeof samples[number];

export const scenarios: Record<Sample, [string, string]> = {
  'Project review': ['Review the startup flow.', 'Check rich text and tool layout.'],
  'Paths & links': ['List the project paths.', 'Inspect paths and links.'],
  'Long read': ['Explain streaming.', 'Check reading position and scrolling.'],
  Interrupted: ['Run the checks.', 'Inspect a partial response.'],
  Permission: ['Run a command.', 'Inspect approval and rejection.'],
  Expiry: ['Ask for approval.', 'Inspect expired approvals.'],
  Disconnect: ['Run a command.', 'Inspect interrupted approvals.'],
};

const review = `## 启动流程

项目把 **选择目录** 和 **启动进程** 分成两步。用户按下 Start Session 之前，只需要维护表单状态。

| 文件 | 职责 | 运行环境 |
| --- | --- | --- |
| \`src/main.tsx\` | 收集目录和 Agent | WebView |
| \`src-tauri/src/main.rs\` | 检查本地目录 | Rust |
| \`src/session.ts\` | 合并流式片段 | WebView |

### 目录校验

先确认传入的是绝对路径，再检查它是否指向文件夹。例如：

\`\`\`rust
use std::path::Path;

fn is_working_directory(path: &Path) -> bool {
    path.is_absolute() && path.is_dir()
}
\`\`\`

> 选择目录和创建会话是两个独立动作。即使刚刚验证过，启动前目录也可能已经被移动。

下一步可以给空路径、中文目录和权限不足的情况各加一条测试。`;

const paths = `### 中文路径与 Markdown 链接

启动配置位于 \`D:\\Work\\示例 项目\\配置\\启动参数.toml\`，文件名后面的标点应该紧跟正文。

- 配置：[启动参数.toml](<D:/Work/示例 项目/配置/启动参数.toml>)
- 入口：[main.rs](<D:/Work/示例 项目/src/main.rs#L42>)，注意这里的 \`cwd\`。
- 官方文档：[Rust Path](https://doc.rust-lang.org/std/path/struct.Path.html)，适用于 Windows 和 macOS。

核对这两种写法：

\`\`\`typescript
const project = String.raw\`D:\\Work\\示例 项目\`;
const config = project + '/配置/启动参数.toml';
\`\`\`

- [x] 保留中文和空格
- [x] 换行不截断路径
- [ ] 点击本地路径后在编辑器中打开文件

---

这是一个较长的网页地址：<https://doc.rust-lang.org/stable/std/path/struct.PathBuf.html#method.into_os_string>。`;

const longRead = `# 什么决定了一次流式阅读的体验？

在终端里，一个回答经常像一卷不断向上移动的纸。我们想要的是另一种体验：**当你停下来读一句话，文字也应该留在那里。**

## 1. 一条消息并不等于一个片段

模型返回的是一连串增量。一个单词可能被拆开，Markdown 的链接也可能在好几次更新之后才完整。客户端可以暂时补齐显示，但保存和复制时应以原文为准。

> 在收到句号之前，用户可能已经开始阅读上一段了。

## 2. 把过程放在合适的位置

当 Agent 先读文件，再执行检查，最后给出总结时，信息出现的顺序很重要。

1. 先说清楚准备调查的问题。
2. 在正文之间留下工具调用的位置。
   - 只关心结果时，一眼就能跳过。
   - 需要核实时，可以展开查看参数和输出。
3. 在结果后给出结论，而不是把所有过程堆在文章顶部。

## 3. 两种滚动意图

| 动作 | 当前意图 | 后续行为 |
| --- | --- | --- |
| 停在底部 | 继续阅读 | 跟随新段落 |
| 向上滚动 | 回看上文 | 保持原位 |
| 点击向下箭头 | 回到最新 | 恢复跟随 |

试着现在向上滚动，找到第二节。下面的内容仍在生成，阅读位置不应被抢走。

## 4. 保留原文

流式展示时，解析器可能会临时补全反引号。复制按钮不应该把这些临时字符一起写入剪贴板。

\`\`\`typescript
function append(previous: string, delta: string) {
  return previous + delta;
}
\`\`\`

拼接片段时既不插入空格，也不删除换行。否则，一段看似正常的代码复制到编辑器以后，就可能不再是原来的代码。

## 5. 从窄窗口回到宽窗口

代码和表格可能比窗口更宽。水平滚动应该发生在它们自己的区域里，不能让输入框跟着整篇文章一起移动。正文则优先自然换行。

**最后做一个小实验**：把窗口缩窄到编辑器旁边，再放大回来。看看你能否立刻找到刚才正在阅读的那一段。`;

function* text(value: string, kind: 'text' | 'thought' = 'text'): Generator<SessionEvent> {
  const chars = Array.from(value);
  for (let i = 0; i < chars.length; i += 5) {
    yield { kind, text: chars.slice(i, i + 5).join('') };
  }
}

function* timeline(sample: Sample): Generator<SessionEvent> {
  if (sample === 'Long read') {
    yield* text(longRead);
  } else {
    yield* text('先确认工作目录，再检查入口文件和配置的关系。', 'thought');
    yield* text('我先看一下项目的启动配置。');
    yield { kind: 'tool', id: 'read', title: 'Read', status: 'running' };
    yield { kind: 'update', id: 'read', changes: { title: 'Read src/main.rs', detail: 'src-tauri/src/main.rs\n\nfn main() {\n    tauri::Builder::default()\n        .run(tauri::generate_context!())\n        .expect("Failed to run Cap");\n}' } };
    yield { kind: 'update', id: 'read', changes: { status: 'done' } };
    if (sample === 'Paths & links') {
      yield* text(paths);
    } else {
      yield { kind: 'tool', id: 'check', title: 'Run cargo check', status: 'running', detail: 'cargo check' };
      if (sample === 'Interrupted') {
        yield { kind: 'update', id: 'check', changes: { status: 'failed', detail: 'Could not find Cargo.toml in the selected directory.' } };
        yield* text('检查没有通过，已读取的文件内容仍然可用。我会先核对当前');
        yield { kind: 'finish', result: 'interrupted' };
        return;
      }
      yield { kind: 'update', id: 'check', changes: { status: 'done', detail: 'cargo check\nFinished dev profile in 0.83s' } };
      yield* text(review);
    }
  }
  yield { kind: 'finish', result: 'done' };
}

let nextKey = 0;

export function play({ sample, speed }: Simulation, emit: (event: SessionEvent) => void) {
  const events = timeline(sample);
  let timer: number;
  let pending: number | undefined;
  function choose(key: number, option: string) {
    if (pending !== key) return;
    pending = undefined;
    window.clearTimeout(timer);
    emit({ kind: 'resolved', key, option });
    timer = window.setTimeout(() => {
      emit({ kind: 'update', id: 'check', changes: { status: option === 'allow' ? 'done' : 'failed' } });
      emit({ kind: 'finish', result: 'done' });
    }, speed === 'Instant' ? 0 : 600);
  }
  function request() {
    const key = pending = ++nextKey;
    emit({ kind: 'permission', key, id: 'check', changes: { title: 'Run command', input: 'echo CAP_DEMO' }, options: [
      { optionId: 'deny', kind: 'reject_once', name: 'Reject' }, { optionId: 'allow', kind: 'allow_once', name: 'Allow once' },
    ] });
    if (sample === 'Permission') return;
    timer = window.setTimeout(() => {
      pending = undefined;
      if (sample === 'Expiry') emit({ kind: 'resolved', key, option: null });
      emit({ kind: 'finish', result: sample === 'Expiry' ? 'done' : 'interrupted' });
    }, 3500);
  }
  function next() {
    const event = events.next().value;
    if (!event) return;
    emit(event);
    if (event.kind !== 'finish') {
      timer = window.setTimeout(next, event.kind === 'text' || event.kind === 'thought' ? 58 : 450);
    }
  }
  const approval = ['Permission', 'Expiry', 'Disconnect'].includes(sample);
  if (speed === 'Normal') timer = window.setTimeout(approval ? request : next, 180);
  else if (approval) request();
  else for (const event of events) emit(event);
  return { choose, stop: () => window.clearTimeout(timer) };
}
