# Cap

A desktop ACP client. This Windows preview uses scripted replies. It validates the working directory but does not start an agent, read project files or execute sample commands.

Select a sample below the composer and send any text. Try **Project review** for tool updates and code, **Paths & links** for file references, **Long read** for scrolling, or **Interrupted** for a partial response. Enter sends, Shift+Enter inserts a line break, and Esc stops playback. The prompt is displayed verbatim and does not change the script.

## Run on Windows

Install Node.js, pnpm, Rust (MSVC), the Visual Studio C++ build tools, and WebView2. From the repository root:

```powershell
pnpm install --frozen-lockfile
pnpm tauri dev
```

Use the desktop window, not the Vite URL. The native folder picker and directory validation require Tauri. Close the window to end the session and stop the dev command with Ctrl+C if needed.

## Check

```powershell
pnpm test
pnpm build
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
```

`pnpm build` checks TypeScript and builds the frontend only. To smoke-test the desktop app, enter a missing path, correct it to an absolute path containing spaces, cancel Browse, then start a session. Check the displayed path and repeat with another folder.
