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

1. Before editing, start a [visual review](README.md#visual-checks) with `--fresh` once. Capture and open the affected views and other consumers of shared styles. Unless asked to redesign, use the existing UI as the reference. Identify what should change and what should stay consistent.
2. Render the same states after editing with `--compare before`. Include relevant hover, focus, selected and disabled states. Check narrow windows and both themes when layout or shared styles change.
3. Open the side-by-side images, whole windows first, then control details. Compare hierarchy, density, spacing, alignment, contrast and consistency with neighboring controls. What looks worse, even if intentional? Prefer the smallest change that solves the problem. Revise or undo your own regressions and inspect fresh results.
4. Report the visual judgment, images reviewed, trade-offs and gaps separately from functional checks. Only count images successfully captured for the revision under review. DOM checks and file generation alone do not count. Leave the captures for inspection until the next review.

Use WebView2 for native behavior; never use real conversations or credentials as screenshot fixtures.
