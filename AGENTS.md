<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": true` in the root `turbo.json` or `turbo.jsonc` to opt in; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->

# rcode

rcode is a desktop workspace for running all of Rigo's coding agents in one place. It runs the agent CLIs he already pays for (Claude Code, Codex, Cursor, Grok Build, Gemini) instead of its own agent loop. Each project gets an orchestrator, direct chats, an Obsidian-compatible docs vault, self-updating memory and preloaded rstack skills.

The full spec is [docs/requirements.md](docs/requirements.md): read it before designing a feature, and cite its IDs (`FR-AG-2`, `NFR-3`) in plans, issues and PRs.

Read [DESIGN.md](DESIGN.md) before any UI work.

## Status

Early scaffold, before milestone M1. The Tauri 2 + React 19 + Vite desktop shell has an overlay titlebar, a full-height translucent sidebar over native macOS vibrancy, a topbar, a local-only New chat screen, and placeholder pages for the other routes. Agent sessions, persistence, and real project and model data are not connected. Sections marked **planned** come from the spec, not from the code: check the code before relying on them, and update this file when they land.

## Stack

- **Monorepo:** Bun 1.2.23 workspaces + Turborepo 2.11 (`apps/*`, `packages/*`).
- **Desktop:** Tauri 2 (Rust 2024 edition), crate `rcode` in [apps/desktop/src-tauri](apps/desktop/src-tauri). Identifier `com.jralvarenga.rcode`.
- **Frontend:** React 19.3, Vite 8, TypeScript 7, Tailwind CSS v4, shadcn/ui on `@ui-sdk/react` primitives, lucide icons.
- **Lint and format:** Biome 2.6, configured in [biome.json](biome.json). ESLint and Prettier are not used.
- **Planned (spec §3):** TanStack Router + TanStack Query (TanStack Start in SPA mode only), a Bun-compiled TypeScript sidecar as the agent host, Agent Client Protocol (ACP) for agents, SQLite (+ FTS5, sqlite-vec), CodeMirror 6, xterm.js + portable-pty.

## Architecture

Current: the Tauri shell loads the Vite-built SPA from `apps/desktop/dist` and, in dev, from the Vite server on port 1420. The window opens at 1292×788 (minimum 800×600). On macOS, `tauri.macos.conf.json` makes it `transparent` with the `sidebar` window effect, which needs `app.macOSPrivateApi` and tauri's `macos-private-api` Cargo feature. `main.tsx` marks `<html data-tauri>` only in the macOS app so the CSS can let the vibrancy through, and the theme provider syncs the native window theme (`core:window:allow-set-theme`). The Rust side registers the opener plugin, a sample `greet` command that nothing calls, and three `gh` commands ([src/gh.rs](apps/desktop/src-tauri/src/gh.rs)): `github_state` (finds `gh` on `PATH`, in `/opt/homebrew/bin`, `/usr/local/bin` and `/usr/bin`, then through the login shell; parses all `github.com` accounts from `gh auth status` and enriches the active one via `gh api user`), `switch_github_account` (`gh auth switch --hostname github.com --user <login>`), and `github_sign_in` (launches `gh auth login --hostname github.com --web` in Terminal on macOS). It never reads `gh`'s token. The webview calls them through [src/lib/github.ts](apps/desktop/src/lib/github.ts), which degrades cleanly outside Tauri. Back/forward history is a small in-memory context ([src/contexts/navigation-history.tsx](apps/desktop/src/contexts/navigation-history.tsx)) until TanStack Router lands. Sidebar rows push paths defined in [src/lib/routes.ts](apps/desktop/src/lib/routes.ts), and [RouteView](apps/desktop/src/components/route-view.tsx) renders New chat at `/` and placeholders elsewhere.

[New chat](apps/desktop/src/pages/new-chat-page.tsx) is the local scaffold for FR-CH-1 and FR-AG-4. It holds drafts and messages in memory and releases attachment URLs when the route unmounts. Files move from draft ownership to message ownership on send. The Tauri window disables native drag handling so the webview receives HTML file drops. Neither files nor messages leave the webview.

Planned, per spec §3 and §4:

- **Webview (React SPA):** UI only. No SSR or server functions, since Tauri serves static assets.
- **Sidecar (TypeScript, Bun binary):** spawns the agent CLIs, runs the orchestrator, memory pass and indexing. It's designed to run headless later for remote mode (spec §12).
- **Rust (Tauri commands):** PTY, file watching, keychain, sidecar lifecycle, and reading the login shell environment so CLIs are found when the app is launched from the Dock. It also owns window-close handling, the tray icon and system notifications. It keeps the app alive in the background while the sidecar reports running work (active turns, agents waiting for approval, or unfinished orchestration, including between tasks) and until any follow-up memory pass or indexing finishes (FR-AG-5).
- **Agents:** each CLI sits behind one provider adapter interface (`startSession`, `sendTurn`, `interrupt`, `respondToPermission`, `resume`, `stopSession` + a typed event stream). The UI only talks to that interface, so adding an agent never touches the UI (NFR-6).
- **Storage:** SQLite for app state, plain Markdown on disk for docs and memory, git for the knowledge repo.

## Project structure

- [apps/desktop](apps/desktop): the Tauri app. `src/` is the React SPA (`@/` aliases `src/`), `src-tauri/` is the Rust crate, config and capabilities.
- [packages/ui](packages/ui): shared shadcn/ui components, hooks, `cn` utility and the Tailwind theme (`globals.css`). Imported as `@repo/ui/components/*`, `@repo/ui/lib/*`, `@repo/ui/hooks/*`, `@repo/ui/globals.css`.
- [packages/typescript-config](packages/typescript-config): shared tsconfig bases.
- [docs](docs): product spec and longer docs.

## Commands

Run from the repo root unless noted. Each was run and passes.

```bash
bun install
bun dev                              # turbo → tauri dev (starts Vite on :1420, compiles Rust, opens the window)
bun run --cwd apps/desktop dev:web   # Vite-only desktop preview
bun run build                        # turbo build: type-check + vite build for every workspace
bun run check-types                  # tsc --noEmit everywhere
bun run lint                         # biome lint --error-on-warnings in every workspace
bun run check                        # biome lint + format check, whole repo
bun run format                       # biome: apply formatting, import order, Tailwind class order
bun run --cwd apps/desktop build:app # release desktop bundle (tauri build)
bunx shadcn@latest add <component> -c apps/desktop   # adds to packages/ui/src/components
cd apps/desktop/src-tauri && cargo check   # Rust only
cd apps/desktop/src-tauri && cargo test    # Rust unit tests
```

- `bun dev` needs `cargo` on PATH. Open a new terminal after installing Rust, or `source ~/.cargo/env`.
- Biome also formats Markdown. `docs/` is excluded on purpose: Biome adds a blank line after the opening `---` of YAML frontmatter, which breaks it.
- After changing `vite.config.ts` or installing a Vite plugin, restart `bun dev`. Reloading the window doesn't reload Vite's config.

## Environment

No environment variables are used yet. `TAURI_DEV_HOST` is read by [apps/desktop/vite.config.ts](apps/desktop/vite.config.ts) only for mobile/remote-device dev. `.env*` files are gitignored.

## Conventions

- Follow the rstack skills: code-guidelines, frontend, backend, app-architecture, testing, issue-management. This file only lists what is specific to rcode.
- **Package manager:** Bun only. Pin exact versions in `package.json` (no `^`), except the `@tauri-apps/*` packages, which follow Tauri's `^2`.
- **Code style:** whatever Biome enforces: 2 spaces, double quotes, no semicolons, ES5 trailing commas, sorted imports. Don't hand-format; run `bun run format`.
- **UI components:** every UI primitive and component comes from shadcn (`bunx shadcn@latest add <component> -c apps/desktop`, which installs into `packages/ui/src/components`). Before building anything, check whether shadcn has it. Only write a component by hand when it's custom to rcode and shadcn has no equivalent (the cat mascot, task board, agent cards), and build it from shadcn primitives where possible. Hand-written shared components go in `packages/ui`; ones used by only one app go in `apps/desktop/src/components`. Don't hand-edit installed shadcn components unless the change is deliberate; prefer composing or wrapping them. Use `cn` from `@repo/ui/lib/utils` for class merging and `cva` for variants.
- **Workspace scripts:** every workspace exposes `lint` and `check-types`, and `build` when it produces output, so turbo can run them.
- **Borrowed code:** code taken from Berd (Apache 2.0) or T3 Code (MIT) keeps its license header and gets an entry in a `THIRD_PARTY_NOTICES` file at the root.
- **Shared packages:** when the sidecar or provider adapters are added, put shared types (adapter interface, event stream, data model from spec §15) in a `packages/*` workspace both sides import.

## Testing

Rust unit tests in [gh.rs](apps/desktop/src-tauri/src/gh.rs) cover GitHub CLI parsing, binary discovery, and process output handling. No frontend test runner is set up yet. Verify the New chat scaffold in the Vite preview and native Tauri window, including file drop, keyboard submit, dialog focus, and first-send docking. Follow the testing skill when adding a runner.

## Deployment

Not set up. Targets from NFR-5: signed and notarized macOS builds, auto-update through the Tauri updater, then Windows and Linux.

## Rules

- Run `bun run check` and `bun run check-types` before finishing any change, and `cargo check` when Rust changed.
- Never add ESLint, Prettier or another formatter: Biome owns lint and format.
- Never hand-roll a UI primitive (button, input, dialog, menu, tabs, etc.) or pull in another component library: use the shadcn component, and write custom components only when shadcn has none.
- Never edit `bun.lock`, `src-tauri/gen/` or `src-tauri/target/` by hand.
- Never hardcode colors or fonts in components: use the theme tokens described in DESIGN.md.
- Keep the desktop frontend a static SPA: no SSR, server functions or Node APIs in the webview. Anything privileged goes through a Tauri command or the sidecar.
- Never read, store or proxy the agent CLIs' credentials. rcode relies on each CLI's own login (FR-AG-3).
- Never write secrets (keys, tokens, `.env` values) to memory, docs, transcripts or the knowledge repo (FR-ME-4, FR-KN-3).
- Never modify a vault's `.obsidian/` folder, or write Markdown that Obsidian can't open (FR-DO-2).
- Keep the Turborepo block at the top of this file intact; turbo rewrites it.
- Update this file, DESIGN.md or `docs/requirements.md` in the same change that alters the architecture, commands, design system or a requirement.

## Open questions

- Where the sidecar lives (`apps/sidecar` or `packages/agent-host`), and how Tauri bundles it as an external binary.
- Which test runner to use: `bun test`, Vitest, or both. Rust tests use `cargo test`.
- Product questions are tracked in [docs/requirements.md §17](docs/requirements.md#17-open-questions): domain, knowledge repo scope, memory-pass model, approval granularity, license, background approval timeout.
