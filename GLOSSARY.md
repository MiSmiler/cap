# Cap

Cap is a focused desktop Agent Client for reading conversations, composing prompts, and working across multiple sessions. It aims to preserve familiar interactions across agents without becoming an IDE.

Cap follows [ACP terminology](https://agentclientprotocol.com/protocol/v1/overview) for sessions, prompt turns, messages, tool calls, and permission requests. The terms below describe Cap's own user interface.

## Language

### Navigation

**Tab Bar**: The top bar containing the tabs, the new tab button, and window controls. It also serves as the window's title bar.

**Tab**: A selectable label in the Tab Bar representing a Page.

**Page**: The working surface associated with a Tab, excluding the Tab Bar. Each Tab has its own Page.

**Launcher Page**: A Page where the user selects a working directory and an agent before starting or resuming a session. Also called the Launcher.

**Chat Page**: A Page for reading and interacting with a session.

### Chat

```text
┌─────────────────────────────────────────────────────┐
│                                                     │
│                         ┌─────────────────────────┐ │
│                         │ User message            │ │
│                         └─────────────────────────┘ │
│                                      Copy  10:32    │
│                                                     │
│  Agent message                                      │ Conversation Area
│  ▸ Thinking                                         │
│  ✓ Read  src/main.rs                       0.3s     │
│  Agent message                                      │
│                                      Copy  10:33    │
│                                                     │
│                         ↓                           │
│  ┌───────────────────────────────────────────────┐  │
│  │ Message…                                  ↑   │  │ Composer
│  └───────────────────────────────────────────────┘  │
│   cap   Antigravity   Model   Effort    Ready   ⚙   │ Status Bar
└─────────────────────────────────────────────────────┘
```

**Conversation Area**: The scrollable region of a Chat Page containing the conversation and its navigation controls. It excludes the Composer and Status Bar.

**Message Footer**: The area beneath a user message or agent reply containing supplementary information and actions, such as timestamps and Copy.

**Composer**: The message input box, including the text editing area and the Send or Stop button. It does not include the Status Bar.

**Status Bar**: The row of session controls and information on a Launcher Page or Chat Page. On the Launcher Page it contains session setup controls; on the Chat Page it shows the current session's details and status.

### Tool calls

**Tool Call Entry**: The representation of one tool call in the Conversation Area, including its execution status, details and any associated permission request.
_Avoid_: Tool panel, Run command panel

**Tool Call Details**: Information about a tool call beyond its title and execution status, such as its input, file changes and output.

**Permission Prompt**: The part of a Tool Call Entry that presents a pending permission request, the operation under review and the available choices.
_Avoid_: Permission panel, Approval card

**Permission Decision**: The user's choice in response to a permission request. Neither cancellation of the request nor the execution outcome is a Permission Decision.

### Session selection

**Folder Picker**: Cap's dialog for selecting a working directory, including path entry and recent folders. Distinct from the native folder picker.

**Session Picker**: The dialog for finding and opening an existing session.
