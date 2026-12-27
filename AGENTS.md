# Cap development

Cap is a compact desktop ACP client for reading long conversations and working across tabs. Keep the conversation prominent. Keep the surrounding controls quiet, aligned and easy to scan.

- Share the session controller and UI between Mock and ACP. Simulate behavior at the session boundary; test wire behavior with the Rust test peer. Add abstractions for observed needs, not hypothetical agents.
- Use the existing control density and shared CSS variables. Keep menu rows, forms, titles and hover fills compact. Preserve click targets and visible keyboard focus. Never shrink reading text or the composer to make controls fit.
- Prefer neutral, low-saturation surfaces and subtle borders. Reserve accent colors for meaningful states and actions so controls don't compete with conversation content.
- Run `pnpm test` and `pnpm build` for frontend changes. For Rust changes run `cargo fmt --check`, `cargo test --locked` and `cargo clippy --locked --all-targets -- -D warnings` in `src-tauri`.

## Domain knowledge

- Before exploring the codebase or discussing product design, read `GLOSSARY.md` and relevant decisions in `docs/adr/` when present.
- Use the glossary's terms in discussions, code, tests and documentation. Flag conflicts with existing ADRs before proposing or implementing a change.

## Visual review for user-visible changes

1. Before editing, capture the affected views and other consumers of shared styles. Record which changes are intentional. See [visual checks](README.md#visual-checks) for reproducible offline captures.
2. Render the same states after editing. Include relevant hover, focus, selected and disabled states. Check narrow windows and both themes when layout or shared styles change.
3. Open and inspect the images themselves, both whole windows and control details. Compare spacing, alignment, density, contrast and visual hierarchy. Investigate unexpected differences, fix regressions and inspect fresh captures. Passing DOM checks and generating files alone do not count.
4. Report functional checks separately from the images reviewed and any gaps. Use WebView2 for native behavior; never use real conversations or credentials as screenshot fixtures.
