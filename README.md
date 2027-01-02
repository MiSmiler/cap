# Cap

A desktop ACP client. Starting an Antigravity session launches `agy acp` from PATH in the selected directory. Choose **New Session** (Enter) to start a conversation or **Resume Session** to search the agent's history for the selected folder. Use the arrow keys and Enter to open a session, or Esc to cancel. Selecting an open session jumps to its tab. Cap uses ACP v1 `session/load` to replay the history provided by the agent. Messages go to the real agent, which can use tools in the working directory. When a tool requests permission, inspect the operation and select one of the agent's options next to the tool. Approval is not proof of execution. Use Esc to request cancellation; previously completed actions are not undone. Choose **Mock** in development to try scripted replies without starting an agent.

Each started tab owns an independent process. Use Ctrl+T to open a tab, Ctrl+Tab or Ctrl+Shift+Tab to switch, Ctrl+1 through Ctrl+8 to jump, Ctrl+9 for the last tab and Ctrl+W to close. A hollow dot indicates work, amber means permission required, blue means unread completion and red indicates an error. New tabs inherit the active folder and agent. The folder picker remembers up to ten recently used folders. Closing an idle tab releases its process; closing with unfinished work asks before stopping tasks or discarding drafts. Cap does not store transcripts, restore running tasks, or coordinate sessions with external clients. Mock sessions have no persistent history.

In an idle session, click the model name below the composer to open the model and effort panel. Choices take effect immediately and the panel stays open so you can adjust both. Press Esc or click outside to close it. Available options come from the agent; some models have no effort selector. Switching models after a conversation starts may prevent cache reuse. **Set as default** saves both current choices for that agent in `~/.cap/config.toml`. Changing a selection alone does not change the default.

Cap applies the saved model and effort on both **New Session** and **Resume Session**, even if the conversation previously used a different model. Saving a default does not change other open sessions. Without a saved default, Cap keeps the agent's choices.

In development, click **Mock** below the composer to choose a scenario and **Instant** or **Normal** playback. **Run Scenario** appends an example exchange; sending your own message plays the same script. Start with **Showcase** for typography and tools. Try **Long Read** for scrolling, **Tool Calls** for expandable details, **Permission** for approvals and **Long Running** in Normal mode for cancellation. **Tool Failure** allows another turn; **Disconnected** requires **Reset Session** to start over. Enter sends, Shift+Enter inserts a line break, and Esc stops playback.

## Run the desktop app

Install Node.js, pnpm and Rust, plus the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform:

- **macOS** — Xcode Command Line Tools (`xcode-select --install`). Full Xcode is not required for desktop development.
- **Windows** — the MSVC Rust toolchain, Visual Studio C++ Build Tools and WebView2.

From the repository root, install dependencies after cloning or when the lockfile changes:

```sh
pnpm install --frozen-lockfile
```

Start the desktop app with the same command in zsh or PowerShell. Tauri starts Vite automatically:

```sh
pnpm tauri dev
```

Use the desktop window, not the Vite URL. The native folder picker, directory validation and agent connection require Tauri. Install and sign in to `agy` before starting a real session. Shell aliases and functions are not used. An enabled custom proxy is passed to the child process only. The optional TCP preflight checks the listening port, not upstream connectivity. Close the window to end the session and stop the dev command with Ctrl+C if needed.

## Check

```sh
pnpm test
pnpm build
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
```

## Visual checks

On Windows with Edge, Python 3.10+ and `python -m pip install playwright`, run `pnpm visual` for all groups or use `pnpm visual --help` for options. For example:

```sh
pnpm visual menus --batch before --fresh
pnpm visual menus --batch before --theme dark --width 420 --scale 2
# After editing, repeat the same configurations:
pnpm visual menus --batch after --compare before
pnpm visual menus --batch after --compare before --theme dark --width 420 --scale 2
```

Use one review per workspace. Start with `--fresh` **once** to clear previous captures and comparisons across all batches. Omit it when adding configurations or retrying within the review. Each run invalidates the requested groups for its batch and configuration before capture. Keep the results until the next review.

Find window and detail PNGs under `.scratch/visual/<batch>/<configuration>/` (default batch: `latest`). `--compare before` pairs new captures with the same scene, theme, size and scale in `before`, writing side-by-side PNGs under the output configuration's `compare/`. Missing matches are reported and skipped. This is visual review, not a pixel-diff test.

Each run starts a private Vite server and a fresh browser with synthetic IPC, settings and session data. No desktop process or sign-in is required. Check native behavior in the Tauri window on the target platform, not in the Edge captures.

`pnpm build` checks TypeScript and builds the frontend only. To smoke-test the desktop app, enter a missing path, correct it to an absolute path containing spaces, cancel Browse, then start a session. Check the displayed path and repeat with another folder.
