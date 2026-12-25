# Cap

A desktop ACP client. The first Windows preview lets you select a local working directory and inspect a simulated session. It does not start an agent.

## Run on Windows

Install Node.js, pnpm, Rust (MSVC), the Visual Studio C++ build tools, and WebView2. From the repository root:

```powershell
pnpm install --frozen-lockfile
pnpm tauri dev
```

Use the desktop window, not the Vite URL. The native folder picker and directory validation require Tauri. Close the window to end the session and stop the dev command with Ctrl+C if needed.

## Check

```powershell
pnpm build
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
```

`pnpm build` checks TypeScript and builds the frontend only. To smoke-test the desktop app, enter a missing path, correct it to an absolute path containing spaces, cancel Browse, then start a session. Check the displayed path and repeat with another folder.
