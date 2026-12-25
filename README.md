# Cap

A desktop ACP client. In this Windows preview, starting an Antigravity session launches `agy acp` from PATH in the selected directory. Cap negotiates ACP v1 and creates a session. Messages go to the real agent, which can use tools in the working directory. Explicit permission requests are cancelled until approval controls are available. Use Esc to request cancellation; previously completed actions are not undone. Choose **Mock** in development to try scripted replies without starting an agent.

Select a sample below the composer and send any text. Try **Project review** for tool updates and code, **Paths & links** for file references, **Long read** for scrolling, or **Interrupted** for a partial response. Enter sends, Shift+Enter inserts a line break, and Esc stops playback. The prompt is displayed verbatim and does not change the script.

## Run on Windows

Install Node.js, pnpm, Rust (MSVC), the Visual Studio C++ build tools, and WebView2. From the repository root:

```powershell
pnpm install --frozen-lockfile
pnpm tauri dev
```

Use the desktop window, not the Vite URL. The native folder picker, directory validation and agent connection require Tauri. Install and sign in to `agy` before starting a real session. Shell aliases and functions are not used. An enabled custom proxy is passed to the child process only. The optional TCP preflight checks the listening port, not upstream connectivity. Close the window to end the session and stop the dev command with Ctrl+C if needed.

## Check

```powershell
pnpm test
pnpm build
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
```

`pnpm build` checks TypeScript and builds the frontend only. To smoke-test the desktop app, enter a missing path, correct it to an absolute path containing spaces, cancel Browse, then start a session. Check the displayed path and repeat with another folder.
