# Testing Cap on Windows

Choose the smallest environment that can demonstrate the behavior in question. These are focused checks, not a release checklist. See [development rules](../AGENTS.md) for required checks and [visual checks](../README.md#visual-checks) for offline captures.

## Choose the environment

- **Mock** exercises the real UI and session controller. On a Mock Chat Page, select Mock in the Status Bar. Use Instant for layout and Normal to interrupt playback or switch tabs. Instant still waits for permission choices.
- **Rust test peer** controls protocol ordering. Use it for late updates, repeated permission requests, failed loads and cancellation races. Do not ask a live model to reproduce a particular event sequence.
- **WebView2** is required for native keyboard, window and desktop IPC behavior. An Edge capture with synthetic IPC cannot establish these results.
- **A real agent** is needed to check launch environment, tool execution and conversation recovery across processes. Record the agent version and OS.

## Isolate a desktop run

`pnpm tauri dev` starts Vite. If port 1420 is occupied, identify the owner before starting another server. Stop only processes you started for the test.

For Playwright, set `WEBVIEW2_USER_DATA_FOLDER` to a temporary directory and `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` to `--remote-debugging-port=<port>` only for the test process. Attach with `connect_over_cdp()` on loopback. Close the test process and remove its temporary data afterward.

A separate WebView2 profile does **not** isolate `~/.cap`, agent history or credentials. Starting a session can update recent folders. Verify that the app uses disposable settings and state before testing writes, or get explicit permission. Do not change the user's proxy or relax permission policies. Use synthetic content for screenshots.

## Check native interactions with Mock

- **Editing:** Confirm a Chinese IME candidate with Enter, insert a newline with Shift+Enter and paste multiple lines. None should submit. A subsequent plain Enter should submit once. While busy, Enter must not submit or erase the next draft. Ask the user to judge word navigation and editing comfort with familiar text; synthetic key events cannot validate that experience.
- **Page isolation:** During Normal playback, scroll up on Page A, expand a tool call and delete a word from a draft. Edit a draft on Page B. Return to A and undo. A's word should return without changing B's draft. Check that background output did not reset the reading position or collapse the tool.
- **Browser shortcuts:** Use disposable pages only. With a draft on one Page and work on another, try Ctrl+R, Ctrl+Shift+R, F5 and Ctrl+F5 from the Composer, Launcher and a dialog. No reload should discard work. Check zoom in, out and reset separately, including keypad plus and minus. Ctrl+0 must reset zoom without changing the reading font size.

## Check a real agent

Use a disposable working directory. A real agent may run tools and persist history outside it. Never put secrets in fixtures.

- **Continuity and replay:** Put a fresh random marker in `marker.txt`. Ask the agent to read only that file and return the marker, then to repeat it from memory without tools. Close the idle Tab, reopen the session through the Session Picker and ask again without supplying the marker. Check visible replay and remembered context separately. Look for duplicate messages and stale permission controls. Record what the agent actually replayed.
- **Permission and stop:** If a harmless action triggers a permission request, try cancelling while it is pending. Wait for the turn to finish before sending again. Verify the old choices are gone. If policy skips the request, report this check as untested. Stopping does not undo completed actions.
- **Isolation and cleanup:** Repeat the marker check in two directories with different contents under the same filename. Close one Tab and verify the other still works. Track only the test processes through startup, Tab close and window exit. An entry process exiting does not prove all descendants exited.
- **Proxy:** Distinguish a TCP listener check, a connection from the agent process to that listener and evidence of upstream routing. Report only the layer observed; omit credentials and payloads.
- **Defaults:** With disposable settings, explicitly save a model and effort, then make a different temporary selection. Fully quit and restart Cap. Check recent folders and create a session: the saved pair should apply. Resume a closed session with different settings and verify the saved pair applies there too. Without a saved default, verify the agent's choices remain intact. A browser refresh is not a restart.
