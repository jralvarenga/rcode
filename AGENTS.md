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

Early scaffold, before milestone M1. The Tauri 2 + React 19 + Vite desktop shell has an overlay titlebar, a full-height translucent sidebar over native macOS vibrancy, a topbar, a Home page, chats with the real agent CLIs, a Settings dialog, a Usage dialog for token use, API cost and plan limits, and placeholder pages for the other routes. Settings → Accounts connects GitHub, Origin, GitLab and Bitbucket through their CLIs. Settings → Agents → Providers detects, signs in, installs and tests the real agent CLIs, and updates the ones with an update command. The New chat model picker lists the models those CLIs report. Chats stream from those CLIs, with permissions, questions, follow-ups and stop. Every chat and draft is saved on this computer and comes back after a restart. Projects are created from folders, a new folder or a clone, and saved too. The Pull requests page reads GitHub pull requests through `gh` and shows each one with its diff. The Docs page lists local Graphify context maps for projects, standalone folders and chats without a folder. Antigravity and Gemini sessions are only tested against fixtures. Sections marked **planned** come from the spec, not from the code: check the code before relying on them, and update this file when they land.

## Stack

- **Monorepo:** Bun 1.2.23 workspaces + Turborepo 2.11 (`apps/*`, `packages/*`).
- **Desktop:** Tauri 2 (Rust 2024 edition), crate `rcode` in [apps/desktop/src-tauri](apps/desktop/src-tauri). Identifier `com.jralvarenga.rcode`.
- **Frontend:** React 19.3, Vite 8, TypeScript 7, Tailwind CSS v4, shadcn/ui on `@ui-sdk/react` primitives, lucide icons, TanStack Router (file-based) and TanStack Query. MDXEditor edits project descriptions. Motion animates the sidebar's rows, torph morphs the Usage dialog's text, recharts (through shadcn's `chart`) draws its chart, and `@pierre/diffs` draws pull request diffs.
- **Lint and format:** Biome 2.6, configured in [biome.json](biome.json). ESLint and Prettier are not used.
- **Storage:** SQLite through `rusqlite` (bundled), in the app's data folder.
- **Planned (spec §3):** a Bun-compiled TypeScript sidecar as the agent host, Agent Client Protocol (ACP) for agents, FTS5 and sqlite-vec, CodeMirror 6, xterm.js + portable-pty.

## Architecture

Current: the Tauri shell loads the Vite-built SPA from `apps/desktop/dist` and, in dev, from the Vite server on port 1420. The window opens at 1292×788 (minimum 800×600). On macOS, `tauri.macos.conf.json` makes it `transparent` with the `sidebar` window effect, which needs `app.macOSPrivateApi` and tauri's `macos-private-api` Cargo feature. `main.tsx` marks `<html data-tauri>` only in the macOS app so the CSS can let the vibrancy through, and the theme provider syncs the native window theme (`core:window:allow-set-theme`). The Rust side registers the opener plugin, a sample `greet` command that nothing calls, the account commands and the agent commands. The first are described under [Accounts](#accounts), the second under [Agent connections](#agent-connections). Routes are files in [src/routes](apps/desktop/src/routes) (TanStack Router); the Vite plugin generates `src/routeTree.gen.ts`, which is committed so `tsc` works on a clean checkout. [__root.tsx](apps/desktop/src/routes/__root.tsx) is the window layout. Settings is a dialog driven by the validated `?settings=<section>` search param ([use-settings.ts](apps/desktop/src/hooks/use-settings.ts)), so the page under it stays mounted; it replaces the history entry, so back and forward only move between pages.

### Chat

[chat-page.tsx](apps/desktop/src/pages/chat-page.tsx) is both `/new` and `/chats/$chatId` (FR-CH-1), through the pathless [_chat.tsx](apps/desktop/src/routes/_chat.tsx) layout. A new chat already has its id, so the first message changes the address without remounting the composer.

- **Store:** [store.ts](apps/desktop/src/lib/chat/store.ts) (zustand) holds every chat outside React, so agents keep working while another page is open. [events.ts](apps/desktop/src/lib/chat/events.ts) is the pure reducer that turns session events into turns.
- **History:** [history.rs](apps/desktop/src-tauri/src/history.rs) keeps `rcode.db`, and [history.ts](apps/desktop/src/lib/chat/history.ts) watches the store and writes to it. Only messages that changed are written: at once, or every second while a reply streams. At launch only the list is read, and a chat's messages when it's opened. Messages are JSON checked by [models/history.ts](apps/desktop/src/models/history.ts): **a new field of a chat, turn or draft must be added there too, or a restart loses it.** Changing the tables needs a step in `migrate`. A reply cut off by a quit comes back as interrupted. The database holds whatever agents read, so it's readable only by the user and must never go into the knowledge repo as it is.
- **Going on after a restart:** a chat's `thread` is the id of its agent's own conversation, and `open_session` resumes it. Clear it whenever that agent no longer knows the whole chat (`forgetAgent`).
- **Drafts:** what is written but not sent lives in the store by chat ([drafts.ts](apps/desktop/src/lib/chat/drafts.ts)), files included. The one being written in New chat is listed once it's left. Drafts have the address of the chat they become.
- **Attachments** are copied to the chat's folder as soon as they are added. After a restart they have no `file`, so read them with `useAttachmentSource` or `readFile`.
- **Tabs:** [tabs.ts](apps/desktop/src/lib/chat/tabs.ts) keeps the open chats' ids in order, in `localStorage` (`rcode.tabs`). The last closed ones can be opened again until the app quits. The page decides which tab is current: [use-chat-tabs.ts](apps/desktop/src/hooks/chat/use-chat-tabs.ts) follows the route, so going from a tab's chat to another shows it in that tab, and any link to a chat just works. Only ⌘-click needs `linkClick` on the link. New chat's tab is the `draftId`, shown at `/new`. A pull request's tab is its GitHub link: it never replaces the current tab, and a chat opened from it doesn't replace it either (`followPage`). Tabs whose chat is gone are dropped once the saved chats are listed, never when listing failed. On macOS the menu bar ([menu.rs](apps/desktop/src-tauri/src/menu.rs)) owns ⌘W, so its Close Tab item sends a `close-tab` event, and Close Window is ⌘⇧W. A subagent's tab is `chatId/agentId` ([subagents.ts](apps/desktop/src/lib/chat/subagents.ts)), shown at `/agents/$chatId/$agentId`, and lasts as long as its chat.
- **Sidebar:** [list.ts](apps/desktop/src/lib/chat/list.ts) puts a chat with a folder under its project, and the rest under Chats. Pinned chats go first, and archived ones are left out.
- **Status and unread:** a chat's last status, `isUnread`, `branch` and `pullRequests` have columns in `rcode.db`, so the sidebar knows them before a chat is opened. A reply makes its chat unread until it's open in the focused window ([use-mark-read.ts](apps/desktop/src/hooks/chat/use-mark-read.ts)).
- **Pull requests:** a chat has any number of linked ones ([pull-request-links.ts](apps/desktop/src/lib/chat/pull-request-links.ts), JSON in `rcode.db`), and shows its branch's own as well. They are linked by hand from the chat (the control under its composer, or its right-click menu), by hand from the pull request's page, when `gh pr create` prints a link, and when a chat is started from a pull request. Unlinking keeps the link as `isHidden`, so the branch doesn't bring it back. The first one still open stands for the chat in the sidebar. When a reply ends, the chat keeps its folder's branch. [pull_requests.rs](apps/desktop/src-tauri/src/pull_requests.rs) looks them up with one read-only `gh api graphql` call for the links and one per folder for its branches, again on focus, every five minutes and after a reply. Only GitHub, and never for the default branch. Chats from before get their branch from git's reflog.
- **Pin, rename, archive and delete:** [organize.ts](apps/desktop/src/lib/chat/organize.ts) only changes the store, and the saver writes it, so a delete can't race a save. From the UI, archive and delete through [use-chat-actions.ts](apps/desktop/src/hooks/chat/use-chat-actions.ts), which first leaves the open chat. Both stop the chat's agent. Sending in an archived chat brings it back. Deleting is for good: it removes the chat, its draft, its attachments and, without a project, the folder its agent worked in, but never a project's files.
- **Speed:** the agent starts on the first keystroke, not on send. Rust batches events for 16 ms and the store applies them once per frame. [use-smooth-text.ts](apps/desktop/src/hooks/chat/use-smooth-text.ts) reveals bursts at an even pace, never more than a moment behind.
- **Follow-ups** sent while the agent works steer it by default: the agent stops and gets the message right away. Settings → General (`followUps` in [preferences.ts](apps/desktop/src/lib/chat/preferences.ts)) can make them wait instead, and ⌘↵ (Ctrl+Enter) does the other one for one message. Either way they go through the queue, which goes out when the agent finishes or is stopped and stays when it failed. Steering waits for `turnStarted`. The next message includes any consecutive interrupted turns and their attachments, since a CLI can drop a prompt even after acknowledging the turn. A waiting message can be edited in place, and isn't sent or steered with until the edit ends (`editQueued`, `finishQueued`).
- **Watches** ([watches](apps/desktop/src/lib/chat/watches)): an agent waits without polling by ending its reply with an `rcode-watch` code block of JSON (`watchNote` in [store.ts](apps/desktop/src/lib/chat/store.ts) tells a new agent how). Kinds: `pullRequest`, `checks`, `command`, `file`, `process`, `url` and `timer`. [src-tauri/src/watches](apps/desktop/src-tauri/src/watches) only reads how each thing stands now (`watch_snapshot`), and [evaluate.ts](apps/desktop/src/lib/chat/watches/evaluate.ts) compares that with the last look and decides when to wake the agent. [runner.ts](apps/desktop/src/lib/chat/watches/runner.ts) starts watches when a reply ends, looks when each is due, and sends a queued follow-up marked with `watch`, so a watch never interrupts the agent. Pull requests and checks are read from GitHub (`gh`, one GraphQL call), GitLab (`glab api`), Bitbucket Cloud (`bkt api`) and Origin (`origin pr`), one file per host. The host comes from the spec's `host`, then the link, then the folder's remote ([remote.rs](apps/desktop/src-tauri/src/watches/remote.rs)), and GitHub when nothing says. Reviews and comments, inline ones included, keep the host's id and when they were last edited, so a review bot that rewrites its summary wakes the agent too. A pull request watch goes on until it's merged or closed, and the rest end with their first finding. Every watch gives up after its `timeout`, and after five failed reads in a row. On macOS and Linux, a `command` watch runs only after the person allows it, unless the chat has Full access and `watch_command_risk` sees no risk. Windows command watches are unsupported. Watches are saved in the chat's data, and `is_watching` reopens their chats at launch so they go on.
- **Subagents** (FR-AG-2): a subagent's start is an `agent` tool call, with its `prompt` and kind (`agent`) when the CLI gives them. What it does are tools with `parentId`, and what it writes are `subagentText` parts, whole messages replaced by id. [subagents.ts](apps/desktop/src/lib/chat/subagents.ts) finds them. The reply branches where one started, the tray says "Working" while any works, and either opens its read-only tab. Claude reports them by `parent_tool_use_id`, and one with `run_in_background` keeps running until its `task_notification`, after its reply ended too: the session doesn't close for being idle meanwhile, and a stopped reply, a closed session or a restart ends it as failed. Codex runs each in a thread of its own, followed from `spawnAgent`'s `receiverThreadIds` until that thread's turn ends. For ACP, rcode says it supports subagents, both ACP v1's `subagents` capability and the `_meta.subagents` extension, so it follows `subagent_update` and Grok Build's (and `cursor-agent`'s) `subagent_spawned` and `subagent_state_update`, then the subagent's own session, whose call ids are scoped by session. Other ACP CLIs only show the call, found by its tool name (`task`, `spawn_subagent`, `delegate`…), a `subagent_type` (`subagentType`) in its input or a title starting with "Task: ", and Gemini and Antigravity are untested.
- **Switching agents** mid-chat, also by steering, opens a new session and hands over the latest messages, their files, and what was done: commands, edits, the plan, and where it stopped (FR-CH-2, [handoff.ts](apps/desktop/src/lib/chat/handoff.ts)).
- **File changes:** [changes.ts](apps/desktop/src/lib/chat/changes.ts) joins a reply's edits into one diff per file. The turn's `changes` win over what its tools report, when there are any. After an undo, the agent is told with the next message.
- **Sources:** [sources.ts](apps/desktop/src/lib/chat/sources.ts) lists the pages a reply opened or links to, only when it used the web.
- **Preferences:** recent folders, the access level, the new-chat model and effort from Settings → Agents → Models, starred models, and the last-used model and effort are kept in `localStorage`, along with follow-up behavior. New chats start with the configured model and effort when available, then the last-used choice, then a provider default. The access level, Full access included, is remembered from a chat's picker and from Settings → Agents → Models, and a saved chat keeps its own.
- The Tauri window disables native drag handling so the webview receives HTML file drops.
- **Math** is drawn with KaTeX ([markdown-math.tsx](apps/desktop/src/components/chat/reply/markdown-math.tsx)). [math.ts](apps/desktop/src/lib/chat/math.ts) first turns the marks agents use (`\( \)`, `\[ \]`, `$ $`) into the one the Markdown parser reads, skips code and prices, and holds back a formula until all of it has arrived.
- Agent Markdown is untrusted: links open in the browser and images show as links. The one exception is a video on this computer (`.mp4`, `.m4v`, `.mov`, `.webm`, `.ogv`, by absolute path, `file://` address or a path in the chat's folders): [chat-video.tsx](apps/desktop/src/components/chat/reply/chat-video.tsx) plays it, since reading it sends nothing anywhere. `video_file` checks it and adds that one file to the asset protocol, whose scope in `tauri.conf.json` starts empty: never widen that scope. A new agent is told how to show one (`videoNote` in [store.ts](apps/desktop/src/lib/chat/store.ts)). Website favicon lookups use a fixed service and only the public registered domain. The reply never fetches the linked page or image itself.

### Home

[home-page.tsx](apps/desktop/src/pages/home-page.tsx) is `/`, the first page. The sidebar's Home row and the topbar's New chat button (`⌘N`, [use-new-chat.ts](apps/desktop/src/hooks/chat/use-new-chat.ts)) replace the old New chat row.

- **Sections** ([components/home](apps/desktop/src/components/home)): Agents, the chats waiting for an answer and those in progress ([use-active-chats.ts](apps/desktop/src/hooks/home/use-active-chats.ts), from the sidebar's list); Plan left, from `agent_usage`; GitHub contributions; and the account's latest pull requests.
- **Loading** ([home-motion.tsx](apps/desktop/src/components/home/home-motion.tsx)): sections reserve space for their expected content. The heatmap lays out an empty year ([placeholder.ts](apps/desktop/src/lib/home/placeholder.ts)), and Plan left and Pull requests keep their last shape in `localStorage` (`rcode.home.*`): only counts and provider ids, never limits or titles.
- **GitHub** ([github_activity.rs](apps/desktop/src-tauri/src/github_activity.rs)): `github_activity` makes one read-only `gh api graphql` call for the contribution calendar and the six latest authored pull requests. Only GitHub's own CLI holds the token.
- **Composer handoff:** Home's pill is the docked `PromptComposer` writing the `/new` draft. The first character (or file) fades Home for 160ms, then [composer-entry.ts](apps/desktop/src/lib/chat/composer-entry.ts) hands its place and shape to New chat, whose composer travels from there and grows out of the pill (`enterFrom`). It's the same draft, so nothing typed on the way is lost, and Enter pressed on the way sends it once New chat's composer has arrived. New chat takes the entry once, and it goes stale after a second.

### Pull requests page

[pull-requests-page.tsx](apps/desktop/src/pages/pull-requests-page.tsx) is `/pull-requests`, the list over the whole page, and [pull-request-page.tsx](apps/desktop/src/pages/pull-request-page.tsx) is `/pull-requests/$owner/$repo/$number`, one pull request (`?tab=files`, Overview when there is no tab). A pull request always opens in a tab of its own, wherever it's opened from: make its links with `pullRequestLink` ([links.ts](apps/desktop/src/lib/pull-requests/links.ts)).

- **List:** [inbox.ts](apps/desktop/src/lib/pull-requests/inbox.ts) turns what was read into its sections (the person's own are split by how their review is going), sorts and filters them, and works out each one's place in its stack from the branches of the open ones, forks left out. How the list is set up lives in [inbox-view.ts](apps/desktop/src/lib/pull-requests/inbox-view.ts), because opening a pull request leaves the page. `j`/`k` move the focus through the rows. The unseen dot compares `updatedAt` with the last one that was open in rcode ([seen.ts](apps/desktop/src/lib/pull-requests/seen.ts), `localStorage`); GitHub's own notifications aren't read.

- **Speed:** a click shows the pull request at once. [pull-request-view.tsx](apps/desktop/src/components/pull-requests/pull-request-view.tsx) draws a `PullRequestPreview`, what the list already read (description included), or `pull_request_preview` for one that isn't in it, and `detail` fills in the rest, so a part that needs `detail` shows a skeleton until then, never an empty state. [preload.ts](apps/desktop/src/lib/pull-requests/preload.ts) reads the first 12 open ones, three at a time, and any row pointed at or focused, unless its `updatedAt` hasn't changed, and the diff as soon as its page opens. The list is read shortly after launch, and the last one is kept in `localStorage` for its account ([kept-inbox.ts](apps/desktop/src/lib/pull-requests/kept-inbox.ts)), without descriptions past 1 MB. In Rust, the inbox's lists and the detail's inline threads and branch rules are separate requests at the same time: GitHub answers them about twice as fast as one big query.
- **Reads** ([pull_request_view.rs](apps/desktop/src-tauri/src/pull_request_view.rs)): `pull_request_inbox` (open ones waiting for your review, yours, assigned to you, and watching, which is what you reviewed, commented on or were mentioned in plus the repositories you watch; and the last 50 closed ones; each is only in the first list it fits, and GitHub has no search for subscriptions: `subscribed:@me` matches it as text), `pull_request_detail` (the body, checks, reviews, comments, inline threads, commits, files, labels, assignees, the default branch and the pull request this one is stacked on) and `pull_request_diff` (the patch, cut at a file past 12 MiB), and `pull_request_choices` (who can review or be assigned, and the repository's labels). Only `https://github.com/<owner>/<name>/pull/<n>` links are accepted. Only `gh` holds the token.
- **Writes** go through one command, `pull_request_edit`, with a `Change`: the description, one label, assignee or reviewer, asking cubic for another review, which posts a comment, a review (approve, comment or request changes) on the commit the person was looking at, making it a draft or ready (`gh pr ready`), closing or reopening it, or a merge. Each runs only on a click, as the account signed in to `gh`, and shows only when GitHub says the person may (`canEdit`, `canManage`). A description is saved only when GitHub still has the text the edit started from. An edit left without saving stays in memory ([description-drafts.ts](apps/desktop/src/lib/pull-requests/description-drafts.ts)).
- **Merging** ([merging.ts](apps/desktop/src/lib/pull-requests/merging.ts)) turns GitHub's `mergeStateStatus`, required checks and approvals into the Merge popover's conditions. A merge sends the head commit the person saw, so GitHub refuses it after a push. GitHub lets an admin past the rules silently, so Rust reads the state again right before merging and only goes past unmet rules with `bypass`, which the person ticks each time. The checkbox needs `viewerCanMergeAsAdmin`, or `current_user_can_bypass` on every ruleset that can hold the merge back, since the first misses organization rulesets. The page asks again every four seconds while GitHub works out whether it can merge.
- **Readiness** ([readiness.ts](apps/desktop/src/lib/pull-requests/readiness.ts)) turns checks, reviews and mergeability into the Overview's status rows. `listReviewers` adds the review bots GitHub doesn't list, since they only comment. A team that was asked comes with its first 30 people.
- **Files** draws the diff with `@pierre/diffs`' virtualized `CodeView`, with GitHub's inline threads as its annotations. Its root must scroll itself (`overflow-y-auto`): it only renders the lines in view, so a parent that scrolls instead leaves the rest, threads included, unrendered. Unified or split and wrap are kept in `localStorage`. The diff is cached by head commit.
- **Stack:** `stackedOn` is an open pull request whose head is this one's base, read from `baseRef.associatedPullRequests`. A pull request based on the default branch has none, even when some pull request's head is that branch.
- **Ask an agent** ([use-ask-agent.ts](apps/desktop/src/hooks/pull-requests/use-ask-agent.ts)) sends everything asked about a pull request to one chat, `usePullRequestChat`. Without one, the first thing asked starts it, in the project whose folder is named like the repository, and later ones find it even while it's an unsent draft (`findPullRequestDraft`). A question and the review, improve, fix-the-checks and fix-the-comments prompts are written into its draft, after anything the person wrote (`addPrompt`), and never sent. "Explain this PR" and "Review this PR" in the toolbar's menu ([pull-request-menu.tsx](apps/desktop/src/components/pull-requests/pull-request-menu.tsx)) do send, since they only read, with the chat's own model and access (`continueChat`), and wait when its agent is working. A saved chat must be read with `openChat` before anything is sent in it, or the message replaces its history.
- **Review with AI** ([use-agent-review.ts](apps/desktop/src/hooks/pull-requests/use-agent-review.ts)) does send: it starts a new chat in the background with the notes written so far, in that project or in none, and a tab of its own, and the page stays. `useStartPrompt` ([use-start-prompt.ts](apps/desktop/src/hooks/chat/use-start-prompt.ts)) is how any page starts a chat with the default model and access without opening it. The last review's chat of each pull request is kept in `localStorage` ([agent-reviews.ts](apps/desktop/src/lib/pull-requests/agent-reviews.ts)). `findReview` also finds one asked any other way in a linked chat, by how its message starts (`reviewRequest`), so the Review button shows it. A review asked in the chat for everything else is `isShared`, and `pickChat` doesn't avoid it.
- **Linked chats** ([use-pull-request-chats.ts](apps/desktop/src/hooks/pull-requests/use-pull-request-chats.ts)) are those linked to it or on its branch. The toolbar's menu opens, links and unlinks them. `pickChat` ([chats.ts](apps/desktop/src/lib/pull-requests/chats.ts)) chooses the one Ask an agent uses: a linked one before one only on its branch, the latest first, and an AI review's chat only when there is no other.

### Projects

A project is a name, an icon and one or more folders (FR-PR-1), shaped by [models/project.ts](apps/desktop/src/models/project.ts) and kept as JSON in `rcode.db`. [store.ts](apps/desktop/src/lib/projects/store.ts) saves it before showing it.

- **Its chats** are the ones that work in one of its folders. Chats keep a folder, not a project id, so a folder belongs to one project at most. A folder with chats that was never added is still listed, with `isSaved: false`, and editing it saves it.
- **Several folders:** a chat starts in one folder of its project, and its agent can work in all of them. The store sends the rest as `otherFolders` and tells the agent once in a message. When a project's folders change, the next message restarts the agent and resumes its conversation.
- **Dialog:** `openProjectDialog()` ([dialog.ts](apps/desktop/src/lib/projects/dialog.ts)) opens it from anywhere. [use-project-form.ts](apps/desktop/src/hooks/projects/use-project-form.ts) holds its logic: the name and icon come from the folder until the person changes them.
- **Icons:** symbols and brands have ids in [icons.ts](apps/desktop/src/lib/projects/icons.ts) that are saved, so never rename one. An image is saved as a data URL. [projects.rs](apps/desktop/src-tauri/src/projects.rs) finds the ones a folder has, monorepo apps included.
- **Cloning** runs `git clone` through the process runner, with `gh` as credential helper for that command only. Only https and ssh links are accepted, never one with a password in it. A failed or canceled clone removes the folder it created.
- **Removing** a project archives its chats, moves its unsent drafts to Chats, and never touches its files.
- **Description:** a Markdown file on disk, `PROJECT.md` in the first folder unless the project's `description` names another. [descriptions.rs](apps/desktop/src-tauri/src/descriptions.rs) reads and saves it. It only accepts `.md` files inside the project's folders, and refuses to save when the file changed since it was read. The first message of a chat tells its agent where it is.
- **Writing the description** ([describe.ts](apps/desktop/src/lib/projects/describe.ts)) runs a session outside of any chat, with "Ask first" and every request denied, so the agent can only read. The agent answers with the text and rcode saves it. A first description is saved at once, and one that would replace a text waits for the person. The prompt is in [describe-prompt.ts](apps/desktop/src/lib/projects/describe-prompt.ts).
- **Editing it** uses [MDXEditor](https://mdxeditor.dev), loaded when the dialog opens. It rewrites a whole file its own way and drops HTML comments, so never save what it returns: `mergeEdit` ([markdown.ts](apps/desktop/src/lib/projects/markdown.ts)) puts only the person's changes into the original. A table cell only reports its text when it's left, so the dialog leaves it before saving.

### Context maps

[context_maps.rs](apps/desktop/src-tauri/src/context_maps.rs) coalesces history, project and pull request changes and runs the bundled [Graphify worker](apps/desktop/graphify/context_map.py) after the history save. On launch it rebuilds from the saved SQLite history, including older chats. Docs lists the results. New agent sessions get the path to their scope's `CONTEXT.md`.

- One map combines all folders in a saved project. A standalone folder gets its own map, and chats without a folder share a map.
- Generated Markdown and `graph.json` live in the app's private data folder. Request and work notes use short local extracts from the saved conversation. PR notes come from the app's GitHub reads and repository backfill through `gh`. Notes link to their chat or PR, and work links to Graphify code nodes when a file can be matched.
- Graphify extracts ASTs locally. The worker respects `.gitignore`, `.graphifyignore` and root `.rcodeignore`. Desktop builds bundle the pinned Python runtime and engine using [build.py](apps/desktop/graphify/build.py). The installed desktop app needs no Python or separate Graphify installation.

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
- **Plan limits** (`agent_usage`, [usage.rs](apps/desktop/src-tauri/src/agents/usage.rs)) send no prompt: Codex `account/rateLimits/read` and Claude's `get_usage` control request. Grok Build (`cursor-agent` or 2.x) has no command for them, so rcode reads its access token from the login keychain (`cursor-access-token`) and asks Cursor's dashboard (`GetCurrentPeriodUsage`), the one exception to FR-AG-3: the token is used for that request only, and never kept, logged or sent elsewhere. Its plan is one weekly billing window. Grok's own 1.x, Antigravity and Gemini don't report them, so they return `None`, never zero. Context use needs an open session, so nothing reports it yet: `UsageControl` takes it as its `context` prop.

### Usage dialog

The sidebar Usage button opens the [Usage dialog](apps/desktop/src/components/usage/usage-dialog.tsx) over the current page through the root search param (FR-AG-3, FR-AG-4). The period, metric and provider filter are stored in `localStorage`. Limits use `agent_usage` for signed-in providers.

- **Transcripts:** [token_usage](apps/desktop/src-tauri/src/usage/mod.rs) scans Codex's `sessions/**/*.jsonl`, Claude Code's `projects/**/*.jsonl`, and Grok Build's `sessions/**/updates.jsonl` under their CLI data directories. The scan runs off the main thread and caches parsed usage by file path, size and modification time. It extracts counters and their attribution fields, and returns local-time buckets with per-model and per-provider totals. Real session IDs stay in Rust. Gemini and Antigravity transcript usage is outside the scan.
- **Pricing:** [pricing.rs](apps/desktop/src-tauri/src/usage/pricing.rs) checks LiteLLM's public rates at most daily and keeps the last valid copy in the app data directory. API estimates use recorded cost where present, then model rates. Records without either are marked unpriced. Pricing and transcript totals never go into the knowledge repo.

### Agent sessions

[src-tauri/src/agents/sessions](apps/desktop/src-tauri/src/agents/sessions) runs the conversations (FR-AG-2, FR-AG-4). Each CLI is an `Adapter` that turns its protocol into the events in [event.rs](apps/desktop/src-tauri/src/agents/sessions/event.rs): Codex `app-server`, Claude stream-json, and ACP for the rest. The UI only knows those events ([session.ts](apps/desktop/src/models/agents/session.ts)), so change both files together.

- **Commands:** `open_session`, `send_turn`, `interrupt_turn`, `answer_request`, `close_session`, `close_all_sessions`, `save_attachment`, `read_attachment`, `delete_attachment`, `undo_changes`, `show_file`, `find_file` (the file that inline code in a reply names) and `video_file` (a video a reply shows). Events arrive in batches through a Tauri `Channel`.
- **Host** ([host.rs](apps/desktop/src-tauri/src/agents/sessions/host.rs)): one thread per session. An idle session closes after 15 minutes and resumes with the next message, and a crashed one restarts.
- **Access** maps to each CLI's own modes. For ACP, rcode answers itself: "Allow edits" only covers edits whose files are all named and inside the chat's folders, never deletes or moves. `cursor-agent` edits files without asking even in `ask`, and the picker says so.
- **Full access** allows everything except risks to a database, a project, personal data or the computer, which are asked each time with the reason. [risk.rs](apps/desktop/src-tauri/src/agents/sessions/risk.rs) decides, and [shell.rs](apps/desktop/src-tauri/src/agents/sessions/shell.rs) reads commands for it. The CLIs' own bypass modes are never used, because they don't say what is about to run: Claude runs in `default` mode with a `PreToolUse` hook, so its own allow rules can't skip a risk, and Codex with `untrusted` approvals and no sandbox. It stops mistakes, but it isn't a sandbox: it can't see what a script file does. A new kind of risk needs a case in its tests, and everyday commands must stay in `everyday_work_never_asks`.
- **More folders** ([prepare](apps/desktop/src-tauri/src/agents/sessions/mod.rs)): Claude gets them with `--add-dir`, Codex as `writableRoots` when it may edit, and the ACP CLIs with their own flag, passed only when their `--help` lists it. The first folder is the working directory.
- **Permissions** show what will really run or be passed on, never the CLI's own summary of it.
- **Changed files** ([snapshot.rs](apps/desktop/src-tauri/src/agents/sessions/snapshot.rs)): the folder is compared before and after a turn with git, so files written by a shell command count too, and each file has one diff with its line numbers. When only edit tools ran, just the files they report are listed. It uses its own index and object store in a temporary folder, removed with the session, and only reads the user's repository. A folder without git works the same. Each of a project's folders is followed on its own, and paths outside the first are absolute. A folder falls back to the edits the agent reports when it takes over a second to read, more than 500 files changed, or another chat of the same project was working at the same time. While commands run, what the user changes by hand counts as well.
- **Undo** ([undo.rs](apps/desktop/src-tauri/src/agents/sessions/undo.rs)) reverses a reply's diffs, all or none, inside the chat's folders only. It refuses when a file no longer holds what the agent wrote, or when a diff was too long to keep whole. Diffs must match the file exactly, so Claude's are rebuilt from the file it reports: its own patch turns tabs into spaces.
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
cd apps/desktop/src-tauri && cargo test live_ -- --ignored --nocapture   # probes the agent and account CLIs installed on this machine, and clones a small public repository
cd apps/desktop/src-tauri && cargo test chat_ -- --ignored --nocapture   # sends two tiny prompts to each signed-in CLI (uses plan quota)
```

- Tauri builds and development also need `uv` on PATH to build the bundled Graphify worker. Build on the target architecture.
- `bun dev` needs `cargo` on PATH. Open a new terminal after installing Rust, or `source ~/.cargo/env`.
- Biome also formats Markdown. `docs/` is excluded on purpose: Biome adds a blank line after the opening `---` of YAML frontmatter, which breaks it.
- After changing `vite.config.ts` or installing a Vite plugin, restart `bun dev`. Reloading the window doesn't reload Vite's config.

## Environment

No environment variables are used yet. `TAURI_DEV_HOST` is read by [apps/desktop/vite.config.ts](apps/desktop/vite.config.ts) only for mobile/remote-device dev. `.env*` files are gitignored.

## Conventions

- Follow the rstack skills: code-guidelines, frontend, backend, app-architecture, testing, issue-management. This file only lists what is specific to rcode.
- **Package manager:** Bun only. Pin exact versions in `package.json` (no `^`), except the `@tauri-apps/*` packages, which follow Tauri's `^2`.
- **Code style:** whatever Biome enforces: 2 spaces, double quotes, no semicolons, ES5 trailing commas, sorted imports. Don't hand-format; run `bun run format`.
- **UI components:** every UI primitive and component comes from shadcn (`bunx shadcn@latest add <component> -c apps/desktop`, which installs into `packages/ui/src/components`). Before building anything, check whether shadcn has it. Only write a component by hand when it's custom to rcode and shadcn has no equivalent (the cat mascot, task board, agent cards), and build it from shadcn primitives where possible. MDXEditor is the one exception, and its toolbar is still made of shadcn components. Hand-written shared components go in `packages/ui`; ones used by only one app go in `apps/desktop/src/components`. Don't hand-edit installed shadcn components unless the change is deliberate; prefer composing or wrapping them. Use `cn` from `@repo/ui/lib/utils` for class merging and `cva` for variants.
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
- Never read, store or proxy the agent CLIs' credentials. rcode relies on each CLI's own login (FR-AG-3). The one exception is Grok Build's plan limits, described under [Agent connections](#agent-connections): never widen it, and never keep, log or send that token anywhere else.
- Never write secrets (keys, tokens, `.env` values) to memory, docs, transcripts or the knowledge repo (FR-ME-4, FR-KN-3).
- Never modify a vault's `.obsidian/` folder, or write Markdown that Obsidian can't open (FR-DO-2).
- Keep the Turborepo block at the top of this file intact; turbo rewrites it.
- Update this file, DESIGN.md or `docs/requirements.md` in the same change that alters the architecture, commands, design system or a requirement.

## Open questions

- Where the sidecar lives (`apps/sidecar` or `packages/agent-host`), and how Tauri bundles it as an external binary.
- Which runner to use for component tests. Pure logic uses `bun test`, and Rust uses `cargo test`.
- Product questions are tracked in [docs/requirements.md §17](docs/requirements.md#17-open-questions): domain, knowledge repo scope, memory-pass model, approval granularity, license, background approval timeout.
