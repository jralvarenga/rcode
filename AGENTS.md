<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": true` in the root `turbo.json` or `turbo.jsonc` to opt in; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->

# rcode

rcode is a desktop workspace for running all of Rigo's coding agents in one place. It runs the agent CLIs he already pays for (Claude Code, Codex, Grok Build, Antigravity, Gemini) instead of its own agent loop. Each project gets an orchestrator, direct chats, an Obsidian-compatible docs vault, self-updating memory and preloaded rstack skills.

The full spec is [docs/requirements.md](docs/requirements.md): read it before designing a feature, and cite its IDs (`FR-AG-2`, `NFR-3`) in plans, issues and PRs.

Read [DESIGN.md](DESIGN.md) before any UI work.

## Status

Early scaffold, before milestone M1. The Tauri 2 + React 19 + Vite desktop shell has an overlay titlebar, a full-height translucent sidebar over native macOS vibrancy, a topbar, chats with the real agent CLIs, a Settings dialog, and placeholder pages for the other routes. Settings → Accounts connects GitHub, Origin, GitLab and Bitbucket through their CLIs. Settings → Agents → Providers detects, signs in, installs and tests the real agent CLIs, and updates the ones with an update command. The New chat model picker lists the models those CLIs report. Chats stream from those CLIs, with permissions, questions, follow-ups and stop. They stay in memory only: nothing saves them yet. The Projects, Docs and Pull requests pages have no data. Antigravity and Gemini sessions are only tested against fixtures. Sections marked **planned** come from the spec, not from the code: check the code before relying on them, and update this file when they land.

## Stack

- **Monorepo:** Bun 1.2.23 workspaces + Turborepo 2.11 (`apps/*`, `packages/*`).
- **Desktop:** Tauri 2 (Rust 2024 edition), crate `rcode` in [apps/desktop/src-tauri](apps/desktop/src-tauri). Identifier `com.jralvarenga.rcode`.
- **Frontend:** React 19.3, Vite 8, TypeScript 7, Tailwind CSS v4, shadcn/ui on `@ui-sdk/react` primitives, lucide icons, TanStack Router (file-based) and TanStack Query.
- **Lint and format:** Biome 2.6, configured in [biome.json](biome.json). ESLint and Prettier are not used.
- **Planned (spec §3):** a Bun-compiled TypeScript sidecar as the agent host, Agent Client Protocol (ACP) for agents, SQLite (+ FTS5, sqlite-vec), CodeMirror 6, xterm.js + portable-pty.

## Architecture

Current: the Tauri shell loads the Vite-built SPA from `apps/desktop/dist` and, in dev, from the Vite server on port 1420. The window opens at 1292×788 (minimum 800×600). On macOS, `tauri.macos.conf.json` makes it `transparent` with the `sidebar` window effect, which needs `app.macOSPrivateApi` and tauri's `macos-private-api` Cargo feature. `main.tsx` marks `<html data-tauri>` only in the macOS app so the CSS can let the vibrancy through, and the theme provider syncs the native window theme (`core:window:allow-set-theme`). The Rust side registers the opener plugin, a sample `greet` command that nothing calls, the account commands and the agent commands. The first are described under [Accounts](#accounts), the second under [Agent connections](#agent-connections). Routes are files in [src/routes](apps/desktop/src/routes) (TanStack Router); the Vite plugin generates `src/routeTree.gen.ts`, which is committed so `tsc` works on a clean checkout. [__root.tsx](apps/desktop/src/routes/__root.tsx) is the window layout. Settings is a dialog driven by the validated `?settings=<section>` search param ([use-settings.ts](apps/desktop/src/hooks/use-settings.ts)), so the page under it stays mounted; it replaces the history entry, so back and forward only move between pages.

### Chat

[chat-page.tsx](apps/desktop/src/pages/chat-page.tsx) is both `/` and `/chats/$chatId` (FR-CH-1), through the pathless [_chat.tsx](apps/desktop/src/routes/_chat.tsx) layout. A new chat already has its id, so the first message changes the address without remounting the composer.

- **Store:** [store.ts](apps/desktop/src/lib/chat/store.ts) (zustand) holds every chat outside React, so agents keep working while another page is open. [events.ts](apps/desktop/src/lib/chat/events.ts) is the pure reducer that turns session events into turns.
- **Speed:** the agent starts on the first keystroke, not on send. Rust batches events for 16 ms and the store applies them once per frame. [use-smooth-text.ts](apps/desktop/src/hooks/chat/use-smooth-text.ts) reveals bursts at an even pace, never more than a moment behind.
- **Follow-ups** sent while the agent works wait in a queue. They go out when it finishes or is stopped, and stay when it failed. **Steer** stops the agent and sends one right away.
- **Switching agents** mid-chat, also by steering, opens a new session and hands over the latest messages, their files, and what was done: commands, edits, the plan, and where it stopped (FR-CH-2, [handoff.ts](apps/desktop/src/lib/chat/handoff.ts)).
- **File changes:** [changes.ts](apps/desktop/src/lib/chat/changes.ts) joins a reply's edits into one diff per file. The turn's `changes` win over what its tools report, when there are any. After an undo, the agent is told with the next message.
- **Sources:** [sources.ts](apps/desktop/src/lib/chat/sources.ts) lists the pages a reply opened or links to, only when it used the web.
- **Preferences:** recent folders and the access level are kept in `localStorage`. Full access is never remembered.
- The Tauri window disables native drag handling so the webview receives HTML file drops. Attachments are copied to the app's data folder when they are sent.
- **Math** is drawn with KaTeX ([markdown-math.tsx](apps/desktop/src/components/chat/reply/markdown-math.tsx)). [math.ts](apps/desktop/src/lib/chat/math.ts) first turns the marks agents use (`\( \)`, `\[ \]`, `$ $`) into the one the Markdown parser reads, skips code and prices, and holds back a formula until all of it has arrived.
- Agent Markdown is untrusted: links open in the browser and images show as links, so nothing loads by itself.

### Accounts

[src-tauri/src/accounts](apps/desktop/src-tauri/src/accounts) connects code hosts through their CLIs, for Settings → Accounts and the topbar menu (FR-PR-2). It shares the login-shell environment, process runner and output reader in [src-tauri/src/cli](apps/desktop/src-tauri/src/cli) with the agents.

- **Hosts:** GitHub (`gh`), Origin (`origin`), GitLab (`glab`) and Bitbucket (`bkt`). Each is one entry in `HOSTS` ([mod.rs](apps/desktop/src-tauri/src/accounts/mod.rs)) plus a parser ([status.rs](apps/desktop/src-tauri/src/accounts/status.rs)); its UI entry is in [hosts.ts](apps/desktop/src/lib/accounts/hosts.ts).
- **Origin** is Cursor's git host. Its docs now call it "Grok Build's git forge"; the CLI is still `origin`. Don't confuse it with the `origin` git remote.
- **Bitbucket** uses a community CLI, because Atlassian's `acli` has no Bitbucket commands.
- **Commands:** `account_status`, `switch_account` (GitHub only), `sign_out_account`, `account_tasks`, `start_account_task` (`signIn`, `install`) and `cancel_account_task`. Task changes arrive as `account-task` events. The webview sends an account's key, and Rust only uses it if the CLI lists it.
- Sign-in runs without a terminal. `gh` prints a one-time code, which the task carries as `code`; the others open the browser themselves.

### Agent connections

[src-tauri/src/agents](apps/desktop/src-tauri/src/agents) connects the CLIs (FR-AG-1, FR-AG-3). Each provider is one entry in `PROVIDERS` ([mod.rs](apps/desktop/src-tauri/src/agents/mod.rs)) plus a status parser ([probe.rs](apps/desktop/src-tauri/src/agents/probe.rs)); its UI entry is in [providers.ts](apps/desktop/src/lib/agents/providers.ts).

- **Environment:** the login shell's environment is captured once and reused for every spawn, then common install folders are searched.
- **Commands:** `agent_status`, `agent_models`, `agent_usage`, `agent_tasks`, `start_agent_task` (`signIn`, `install`, `update`), `cancel_agent_task` and `test_agent_connection`. Task changes arrive as `agent-task` events. The webview sends only a provider id and an action, never command text.
- **Status** comes from each CLI's own non-interactive command, never from its credential files. Exit codes alone aren't trusted: a signed-out `grok models` exits 0. What can't be read is `unknown`, never signed out. Gemini CLI has no status command, so it's always `unknown`, and its sign-in opens in Terminal.
- **Test connection** does the handshake of the protocol sessions will use (Codex `app-server`, Claude stream-json, ACP for the rest) and sends no prompt.
- **Processes** ([process.rs](apps/desktop/src-tauri/src/cli/process.rs)) each get their own session, a timeout and a group kill, so a hanging grandchild can't block the app. Spawn every CLI through it.
- **Grok Build** is one provider with three possible executables ([locate.rs](apps/desktop/src-tauri/src/agents/locate.rs)): the unified 2.x CLI, or one of the two it replaced, `cursor-agent` and Grok 1.x. It prefers them in that order, and Update runs the legacy CLI's own switch to 2.x. Never resolve plain `agent` or `cursor`: the first can belong to either CLI and the second is the IDE.
- **Models** (`agent_models`, [models.rs](apps/desktop/src-tauri/src/agents/models.rs)) are read from the CLI, never hard-coded: Codex `model/list`, Claude's `initialize`, Grok's ACP model state, `cursor-agent models`, `agy models`, and Gemini's ACP `session/new`. CLIs that list one id per effort (`gpt-5.5-high`) are joined into one model, and each effort keeps the id to pass.
- **Plan limits** (`agent_usage`, [usage.rs](apps/desktop/src-tauri/src/agents/usage.rs)) also come from the CLI and send no prompt: Codex `account/rateLimits/read` and Claude's `get_usage` control request. The other CLIs don't report them, so they return `None`, never zero. Context use needs an open session, so nothing reports it yet: `UsageControl` takes it as its `context` prop.

### Agent sessions

[src-tauri/src/agents/sessions](apps/desktop/src-tauri/src/agents/sessions) runs the conversations (FR-AG-2, FR-AG-4). Each CLI is an `Adapter` that turns its protocol into the events in [event.rs](apps/desktop/src-tauri/src/agents/sessions/event.rs): Codex `app-server`, Claude stream-json, and ACP for the rest. The UI only knows those events ([session.ts](apps/desktop/src/models/agents/session.ts)), so change both files together.

- **Commands:** `open_session`, `send_turn`, `interrupt_turn`, `answer_request`, `close_session`, `close_all_sessions`, `save_attachment`, `undo_changes` and `show_file`. Events arrive in batches through a Tauri `Channel`.
- **Host** ([host.rs](apps/desktop/src-tauri/src/agents/sessions/host.rs)): one thread per session. An idle session closes after 15 minutes and resumes with the next message, and a crashed one restarts.
- **Access** maps to each CLI's own modes. For ACP, rcode answers itself: "Allow edits" only covers edits whose files are all named and inside the chat's folder, never deletes or moves. `cursor-agent` edits files without asking even in `ask`, and the picker says so.
- **Permissions** show what will really run or be passed on, never the CLI's own summary of it.
- **Changed files** ([snapshot.rs](apps/desktop/src-tauri/src/agents/sessions/snapshot.rs)): the folder is compared before and after a turn with git, so files written by a shell command count too, and each file has one diff with its line numbers. When only edit tools ran, just the files they report are listed. It uses its own index and object store in a temporary folder, removed with the session, and only reads the user's repository. A folder without git works the same. It falls back to the edits the agent reports when the folder takes over a second to read, more than 500 files changed, or another chat worked in the same folder. While commands run, what the user changes by hand counts as well.
- **Undo** ([undo.rs](apps/desktop/src-tauri/src/agents/sessions/undo.rs)) reverses a reply's diffs, all or none, inside the chat's folder only. It refuses when a file no longer holds what the agent wrote, or when a diff was too long to keep whole. Diffs must match the file exactly, so Claude's are rebuilt from the file it reports: its own patch turns tabs into spaces.
- **Resuming:** when a CLI can't resume its conversation, the session reports `forgotten`, and the next message opens a new one with the earlier messages.
- **Folders:** [workspaces.rs](apps/desktop/src-tauri/src/workspaces.rs) lists and switches git branches (`workspace_branches`, `switch_branch`). A chat without a project gets a folder in the app's data.
- Sessions run in Rust for now, not in the sidecar the spec plans, because the process runner and login-shell environment are already there.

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
bun run --cwd apps/desktop test      # frontend unit tests (bun test)
cd apps/desktop/src-tauri && cargo check   # Rust only
cd apps/desktop/src-tauri && cargo test    # Rust unit tests
cd apps/desktop/src-tauri && cargo test live_ -- --ignored --nocapture   # probes the agent and account CLIs installed on this machine
cd apps/desktop/src-tauri && cargo test chat_ -- --ignored --nocapture   # sends two tiny prompts to each signed-in CLI (uses plan quota)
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

Rust unit tests run with `cargo test`. Pure frontend logic is tested with `bun test`, in a `__tests__` folder next to the code. There is no component test setup yet. Agents only run in the native Tauri window, so verify chats there: first-send docking, streaming, permissions, stop, follow-ups, file drop and keyboard submit. Follow the testing skill when adding a runner.

## Deployment

Not set up. Targets from NFR-5: signed and notarized macOS builds, auto-update through the Tauri updater, then Windows and Linux.

## Rules

- Run `bun run check` and `bun run check-types` before finishing any change, and `cargo check` when Rust changed.
- Never add ESLint, Prettier or another formatter: Biome owns lint and format.
- Never hand-roll a UI primitive (button, input, dialog, menu, tabs, etc.) or pull in another component library: use the shadcn component, and write custom components only when shadcn has none.
- Never edit `bun.lock`, `src/routeTree.gen.ts`, `src-tauri/gen/` or `src-tauri/target/` by hand.
- Always put shadcn's `scroll-fade` (or `scroll-fade-x`) on every element that scrolls, in new and existing UI. Backgrounds and borders go on a wrapper, because the fade masks them too. See [DESIGN.md → Scrolling](DESIGN.md#scrolling).
- Never hardcode colors or fonts in components: use the theme tokens described in DESIGN.md.
- Keep the desktop frontend a static SPA: no SSR, server functions or Node APIs in the webview. Anything privileged goes through a Tauri command or the sidecar.
- Never read, store or proxy the agent CLIs' credentials. rcode relies on each CLI's own login (FR-AG-3).
- Never write secrets (keys, tokens, `.env` values) to memory, docs, transcripts or the knowledge repo (FR-ME-4, FR-KN-3).
- Never modify a vault's `.obsidian/` folder, or write Markdown that Obsidian can't open (FR-DO-2).
- Keep the Turborepo block at the top of this file intact; turbo rewrites it.
- Update this file, DESIGN.md or `docs/requirements.md` in the same change that alters the architecture, commands, design system or a requirement.

## Open questions

- Where the sidecar lives (`apps/sidecar` or `packages/agent-host`), and how Tauri bundles it as an external binary.
- Which runner to use for component tests. Pure logic uses `bun test`, and Rust uses `cargo test`.
- Product questions are tracked in [docs/requirements.md §17](docs/requirements.md#17-open-questions): domain, knowledge repo scope, memory-pass model, approval granularity, license, background approval timeout.
