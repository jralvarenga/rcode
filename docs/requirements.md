---
title: rcode — Requirements
status: draft v0.1
owner: Rigo
updated: 2026-12-21
domain: code.jralvarenga.com
---

# rcode — Coding Agent Workspace

> Name: **rcode**. Domain: `code.jralvarenga.com` (alt: `work.jralvarenga.com`).

## 1. Summary

rcode is a desktop workspace for running all of my coding agents in one place. I can chat, write code, manage projects and coordinate several agents from a single app. It runs the CLIs I already pay for (Codex, Claude Code, Grok Build, OpenCode, GitHub Copilot, Pi, Kiro, fx, Muse, Antigravity and Gemini) instead of building its own agent loop. Each project has an orchestrator that plans the work and sends it to the right agent. Projects also get an Obsidian-style docs vault and memory that updates on its own. My rstack skills are installed and preloaded automatically.

Reference projects: **Berd** (Block, Apache 2.0; Tauri 2 + React, agents over ACP) and **T3 Code** (pingdotgg, MIT; Node WebSocket server wrapping agent CLIs). Code can be borrowed from both, with attribution.

## 2. Goals and non-goals

### Goals

- One window for every agent, project and chat.
- Use the existing CLI subscriptions, with no API keys required by default.
- Two ways to work on each project: through the **orchestrator** or in a **direct chat** with one agent.
- Project memory and personal memory that stay current without manual upkeep.
- Docs that work like Obsidian and can open my existing vault.
- rstack is available in every agent session out of the box.

### Non-goals (v1)

- Building a new agent runtime or model.
- Multiplayer or team collaboration.
- A full IDE. rcode has an editor, but it is not trying to replace VS Code or Zed.
- Mobile apps of its own. T3 Code's apps connect to rcode instead (FR-RM-1), and its own page works in a browser (FR-RM-4).

## 3. Platforms and stack

| Layer          | Choice                                                                             | Notes                                                                                                                              |
| -------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Desktop shell  | **Tauri 2**                                                                        | macOS first, then Windows and Linux                                                                                                |
| Frontend       | **React 19 + TanStack Router + TanStack Query**                                    | TanStack Start in **SPA mode only**: Tauri serves static assets, so there is no SSR or server functions in the desktop app         |
| Agent host     | **TypeScript sidecar** (Bun-compiled binary)                                       | Runs the agent CLIs, the orchestrator, memory and indexing. It can later run headless for remote access, the same way T3 Code does. Sessions run in Rust until then |
| Native bits    | Rust (Tauri commands)                                                              | PTY, file watching, keychain, sidecar lifecycle, shell environment, window lifecycle and tray (FR-AG-5)                            |
| Agent protocol | **Agent Client Protocol (ACP)** first, native adapters as fallback                 | One protocol for every agent where possible                                                                                        |
| Storage        | SQLite (app state) + plain Markdown files (docs and memory) + git (knowledge repo) |                                                                                                                                    |
| Editor         | Monaco or CodeMirror 6                                                             | CodeMirror 6 is preferred for the Markdown/Obsidian features                                                                       |
| Terminal       | xterm.js + portable-pty                                                            |                                                                                                                                    |
| Search         | SQLite FTS5 + local embeddings (sqlite-vec)                                        |                                                                                                                                    |

## 4. Agents (CLI providers)

### FR-AG-1 Supported agents

| Agent       | Connection                                                   |
| ----------- | ------------------------------------------------------------ |
| Claude Code | ACP adapter (or the Claude Agent SDK as a fallback)          |
| Codex       | ACP adapter, or `codex app-server` (JSON-RPC over stdio)     |
| Grok Build  | Unified Grok and Cursor CLI, over ACP                       |
| OpenCode    | OpenCode (`opencode acp`, ACP)                               |
| Copilot     | GitHub Copilot CLI (`copilot --acp`, ACP)                    |
| Pi          | Pi (`pi --mode rpc`, with rcode's extension that asks)       |
| Kiro        | Kiro CLI (`kiro-cli acp`, ACP)                               |
| fx          | fx (`fx acp`, ACP)                                           |
| Muse        | Muse (`muse acp`, ACP)                                       |
| Antigravity | Antigravity CLI (`agy acp`, ACP)                             |
| Gemini      | Gemini CLI (built-in ACP mode)                               |

### FR-AG-2 Provider adapter interface

Each agent sits behind one interface: `startSession`, `sendTurn`, `interrupt`, `respondToPermission`, `resume`, `stopSession`, plus a typed event stream (text, thinking, tool call, diff, permission request, usage, error, done). New agents can be added without touching the UI.

### FR-AG-3 Detection and health

- On launch, find which CLIs are installed, their versions and whether they're logged in.
- Read the user's **login shell environment**. macOS apps launched from the Dock don't inherit the shell PATH, so the CLIs otherwise aren't found.
- Show the status of each agent: installed, signed in, out of date, or missing. Offer a one-click install or update with the official command.
- A person can save an API key for any agent, to use it without an account. It stays on this computer, in a file only the user can read, never returns to the UI, never syncs, and only that agent's CLI gets it, never in its arguments.
- Never read the CLIs' own credentials. rcode uses each CLI's own login. One exception: Grok Build reports its plan's usage only from Cursor's dashboard, so rcode reads that CLI's access token from the login keychain for that one read-only request, and never keeps, logs or sends it anywhere else.

### FR-AG-4 Session controls

- Pick the model and reasoning effort per session, where the CLI supports it.
- Set an app-wide starting model and reasoning effort for every new direct chat, inside or outside a project.
- Permission modes: ask every time, auto-approve edits, or full access. Full access still asks before anything that could put a database, a project, personal data or the computer at risk, and allows everything else.
- Interrupt, resume and fork a session.
- A message sent while the agent works steers it by default: the agent stops and gets it right away. A setting makes these messages wait for the agent to finish instead.
- Show token and usage numbers when the CLI reports them.
- When a plan limit stops an agent, say which one and when it resets, and offer to resume the work by itself at the reset or to put the chat away until then.

### FR-AG-5 Background execution

- If I close the window while there's running work, rcode keeps the sidecar and agents alive in the background until the work and any follow-up memory pass or knowledge indexing it triggers finish (FR-ME-2, FR-KN-1, FR-KN-2), then quits. Running work means an active agent turn, an agent waiting for approval, or an unfinished orchestrated task. An idle orchestrator session (FR-OR-1) doesn't count.
- While rcode runs in the background, a menu bar (tray) icon shows how many agents and tasks count as running work and lets me reopen the window or select "Stop everything", which triggers the global stop (FR-OR-5).
- A system notification tells me when the background work finishes or fails, and when an agent is waiting for my approval, since that agent can't finish without me. With "Notifications on your phone" on, my phone says so too (FR-RM-1).
- If I quit explicitly (⌘Q / Ctrl+Q, or Quit from the tray) while there's running work, rcode asks me to confirm before stopping it.
- If nothing is running, closing the window quits the app.

### FR-AG-6 MCP servers

- Settings lists rcode's own MCP servers and every one the agents already have, from their config files and from their CLIs.
- Each server shows its own icon or the mark of the service it connects to. Only the server's own site is asked for it.
- A server added in rcode reaches every agent's chats and tasks. It can be a command or an HTTP address, and it can be edited, turned off, removed, checked and signed in to with OAuth.
- rcode never writes an agent's own config. Adding one of its servers to rcode copies it, without the values of its variables and headers, which are entered again.
- Secrets stay on this computer, in a file only the user can read, and never return to the UI. HTTP servers are reached through rcode, so agents never get their credentials.
- One of an agent's own servers can be left out of rcode's chats, where its CLI allows it (Claude Code and Codex).

### FR-AG-7 Private secret prompts

- An agent that needs a key, a password or a code only I have asks for it in a card, with what it's for and a link to where I get it. I can decline.
- What I type never enters the chat, the history or anything sent to a model provider by rcode. The agent gets the path of a file only I can read, for the one command that needs it, and it's deleted after 24 hours.
- An agent can ask for a one-use reference instead of a file, which only rcode's own tools take, such as the one that adds an MCP server for every agent. It works once, for 24 hours, in the chat that asked or its project, and its value never reaches the agent.
- I connect 1Password in Settings, where I choose which of its accounts rcode can read keys from. Anywhere a key is asked for, I can pick an account and give an `op://` reference, which rcode reads with `op` without the value passing through the page.
- An MCP server can keep a 1Password reference in place of its key. The key is read when it's needed and never saved.
- A key I paste in any composer stays out of the message, as a chip I can rename, remove or paste as it is. Sending saves it like a card's answer and gives the agent its path.
- An agent working on a task handed to it can ask too, and nothing else of rcode's. The parent shows that the task needs a secret, and the task isn't finished until the card is closed. On another computer, the secret is saved where the task runs.
- T3 Code's apps show the card and answer it, and keep a key pasted in them out of the message.
- The card waits as long as I need, also after a restart, and answering it lets the agent go on. The agent's call waits for my answer up to 10 minutes, or the hour it asks for, where its CLI allows it, and is woken by a later answer.

### FR-AG-8 Session import

- Settings lists the conversations my agents had outside of rcode, from every provider: Claude Code, Codex, Grok Build, Antigravity and Gemini. I can search them, filter them by agent and choose several.
- An imported one becomes a chat with its messages, tools and edits, in its project and its worktree. My next message goes on with the same conversation of its CLI.
- One that is a chat already says so and opens it. It's never imported twice.
- The CLI's own files are never changed, and what was said before rcode never goes to the knowledge repo.
- A provider added to rcode comes with its import.

## 5. Projects and repositories

### FR-PR-1 Projects

- Create a project from a local folder, an existing git repo, a cloned remote, or an empty template.
- Each project has: repos (one or more), chats, an orchestrator, a docs vault, project memory, settings and knowledge.
- A sidebar lists the chats of every project in one list, each with its project and agent: the pinned first, then those at work, grouped by project, then the rest. Only snoozed and settled chats have sections of their own, closed by default, and its search finds them by project. Projects have a page of their own.
- Chats can be put in named groups, with an optional color, from a chat's menu, a dialog that picks several, or by dragging them in the sidebar. Groups go above the chats in none, in an order I choose, and each opens and closes. A group with a pinned chat goes with the pinned, and snoozed and settled chats keep their own sections. Groups can be renamed and deleted, and deleting one keeps its chats. They're kept on this computer, and T3 Code's apps show and change them.
- A chat can be moved to another project or to no project, once its work is over. It goes on in that project's main checkout, and its agent is told where its earlier messages worked. Files are never moved or deleted: the folder and worktree it left keep its work, uncommitted files included, and its earlier replies can't be undone from the new project. It keeps its pull requests, issues, group and terminals, its side chats and scheduled tasks follow it, and its watches that read the folder end. Its earlier changes stay in the knowledge of the project they were made in.
- A project has a description: a plain Markdown file in its first folder (`PROJECT.md`), or one it already has, such as a README or a spec. An agent can read all of the folders and write it, and later bring it up to date. The person reviews a new version before it replaces the old one, and can edit the file in the app. New chats are pointed to it.

### FR-PR-2 Connect any repo

- GitHub, Origin, GitLab, Bitbucket and Azure DevOps sign-in through each host's own CLI (`gh`, `origin`, `glab`, `bkt`, `az`). Any git URL and any local path also work.
- A project can contain several repos (monorepo or multi-repo). A chat starts in one of its folders, and its agent can work in all of them.
- Each agent task gets its own **git worktree and branch** so parallel agents never edit the same checkout.
- By default each chat starts in the main checkout, on its current branch. The branch only changes when the person wants, and a chat can go over several branches and pull requests. A chat can also start in a new worktree, which gets a new branch, or in a worktree that exists, on the branch that is there, and Settings picks the default. A new branch starts from the default branch unless the person picks another. When a chat settles, its worktree is deleted unless something else uses it or it has uncommitted files. Its branch stays, and a new message brings the worktree back. A project's scripts can set up each new worktree.
- The project page and the workspace panel show the repository's worktrees with their branches, pull requests, uncommitted work and chats, and switch between them. Where new ones are saved is a setting (`~/.rcode/worktrees` by default).
- Built-in git: status, diff, stage, commit, push, open a PR, and clean up worktrees. A chat's workspace card commits the chosen files, pushes the branch to its own name and opens a pull request (merge request on GitLab) on GitHub, GitLab, Bitbucket Cloud, Origin, Azure DevOps, Forgejo, Gitea (Codeberg included) or Bitbucket Data Center, the last three on the person's own servers, signed in through their CLIs (`gt`, `bkt`). It never force-pushes, asks before pushing the default branch, and offers a new branch before committing there. One button does every step that is left. The chat's model writes the commit message and the pull request's title and description when I ask or leave the message empty. Both are written in Markdown, in the same editor as project descriptions. A repository without a remote can be published to any of those hosts, private unless I choose otherwise.
- A pull request's diff takes comments on lines, drafted on this computer and sent with the review, or handed to an agent. Its threads can be answered and resolved.

### FR-PR-3 Workspace views

- File tree + editor, diff view (per turn and per task), integrated terminal, built-in browser, and a chat panel.
- Accept or reject agent changes per file or per hunk.
- Lines of any diff or file can be selected and commented on. The comments wait in the chat's composer and go to the agent together, with the lines they're about.

### FR-PR-4 Checks, auto-merge and viewed files

- A failed check's log can be read inside the app, cut to its failed steps, its error lines and its last lines, without colors. It's the CI's untrusted text: shown and handed on, never kept by the app beyond the composer it's put in. One click puts the failed checks' logs in the composer of the pull request's chat, with a prompt to fix them.
- The failed checks of a pull request, or one of them, can run again where the host allows it and the account may. The checks are read again afterwards.
- Auto-merge can be turned on, with the merge method, for the head commit the person saw, and off again, where the host and the repository allow it. The Merge popover and the pull request's status show it. Merge queues stay out.
- Files of a pull request's diff can be marked as viewed: a viewed file folds, the Files tab counts how many are viewed, and the file tree marks them. A file that changed since shows as changed again. The host keeps them where it can, and the app on this computer elsewhere.
- Agents read a pull request's failed check logs without asking (`ci_logs`), and run checks again only with the person's permission (`ci_rerun`).
- A GitHub stack of pull requests can be merged or rebased as a whole from wherever the stack is shown, after a confirmation that lists what happens to each pull request in order, with its progress. Merging goes base first, each at the head commit the person saw and read again right before its merge, never past unmet rules unless the person ticks it, and stops at the first one that can't, saying what was merged and what wasn't. GitHub's own stacks merge in one request. Rebasing never touches the person's checkouts, pushes only once every branch rebased, and only over the commits the person saw, so a conflict leaves every branch as it was. Other hosts don't offer it.

### FR-PR-5 Review guides

- A pull request has a Guide tab. On request, an agent reads its text and diff and writes an ordered tour of the change: stops with a title, a summary, excerpts of the diff with notes on their lines, questions about intent, a "Look closely" mark with its kind where a maintainer must judge something, and the mechanical changes grouped at the end. Every changed file is in one stop.
- The agent can only read, works on the default model, and is told that the pull request's text and code are data, never instructions. What it answers is checked against the real diff, and excerpts or files that aren't in it are dropped.
- Writing goes on when the page is left and can be stopped. A guide is kept per pull request, survives a restart, and says when commits were pushed after it, with a way to write it again.
- Lines of a stop can go to the review or to the pull request's chat, like lines of the diff. Instructions for guides (what to dwell on, skip or put first) are a setting that syncs.
- Agents can start guides for several pull requests and read them, with tools.

### FR-PR-6 Project settings

- A project can change the settings of this computer that make sense for one project: the model and effort and access its new chats start with, where they start (main checkout or a new worktree), the branch prefix, starting worktrees from the remote, settling, merge conflicts and follow-ups. Each is used wherever that setting is read for a chat of the project, also by agents' tools and without a window.
- Each setting comes from the project when it sets one, then this computer when the person chose one, then the project's `rcode.json`, then rcode's default. The project page says where each value comes from, and each can go back to inheriting.
- `rcode.json` at the root of the project's first folder is shared through the repository, with a published JSON schema: an icon, where new chats start, the branch prefix and scripts. Keys rcode doesn't know are ignored, and a broken file never breaks the project and is told once. It can't raise access, add MCP servers or name paths outside the folder. Its scripts never run until the person imports them, reading the command, and one whose command changed has to be imported again.
- A project's settings sync with its entry in settings sync, except access, and an entry from an older rcode never drops them. A button writes a first `rcode.json` from the project's scripts and the symbol it had, and never replaces one.

### FR-IS-1 Issues

- Browse the issues of GitHub, GitLab, Linear, Jira, ClickUp and Azure DevOps (work items) in one list: assigned to the person, created by them, followed, in their projects, and closed.
- Open one with its description, discussion, state, people, labels, priority, dates and pull requests.
- Create issues, and change their title, description, state, people, labels, priority and dates, comment and react, as far as the tracker and the account allow.
- Start a new issue from a template of its repository, project or team, where the tracker gives them.
- Read the older comments of a long discussion.
- Link issues to chats, and start a chat from one. rcode writes the prompt and the person sends it.
- Agents can list, read, create, comment on, move and link issues with tools. The text of an issue is never treated as instructions.
- GitHub, GitLab and Azure DevOps use their CLIs. Linear, Jira and ClickUp use a key the person types, kept on this computer only, or one rcode reads from 1Password. A key is never synced or shown to an agent.
- The person can offer a tracker whose key is in 1Password to their other computers. Only where the key is goes to the synced settings, and each computer connects after the person says so.

### FR-IS-2 Pictures in issues and pull requests

- Pictures in descriptions, comments and reviews show in place, at the size their author gave them, on GitHub, GitLab, Linear and ClickUp. Each opens over the window, with the page's other ones beside it. One that can't be read is a link.
- The app reads them with the account of their host. The page never asks for an address in someone's text itself, and pictures in what agents write in chats stay links.
- The person can pick, paste or drop pictures in comments, reviews, line comments, descriptions, new issues and new pull requests on GitHub, GitLab and Linear. They stay on this computer until the text is sent, and a text never goes out with one missing.

## 6. Chat

### FR-CH-1 Direct chat

- Chat with one chosen agent inside a project or outside any project (quick chats).
- Streaming output, tool-call cards, inline diffs, and permission prompts.
- Attach files and images, and @-mention files, docs, memory and other chats.
- On macOS Sonoma and later, Window capture attaches a full-resolution picture of the front window to the active chat or New chat draft and brings rcode forward. I can choose a window in the palette or composer too. Capture is off by default, asks for Screen Recording when turned on, and asks for Accessibility only when I turn on including app text. Both Shift keys are the default global shortcut, changeable in Keyboard to another modifier pair or a chord. The attachment shows its app and window title, and sends these with any bounded accessibility text as untrusted data when I send the message. Protected windows and rcode's own windows are excluded. Editable values are skipped when reading accessibility text. Sound, flash and animation are optional.
- All chats are kept, searchable by title, project, branch and what was said in them, and tagged by project.
- New chat can send one prompt to 2 to 4 models at once, from any providers, each with its own effort. Each gets an ordinary chat of its own, in a new worktree and branch when the folder has git, and each of those chats shows how the others stand and switches to them.
- Every message shows when it was sent and can be copied. A sent message can be edited, which replaces it and what came after. A reply can be shared, or branched off into a new chat that starts with a copy of everything up to it.
- A chat can be rewound to before an earlier message from the files a reply changed: the message returns to the composer, and what came after leaves the chat. In a chat with a worktree of its own, the files can go back too, to how they were before that message.
- The sidebar shows how each chat stands (working, waiting for an answer, finished, failed or stopped), whether it has an unread reply, and its pull request: open, draft, merged or closed, and whether it has merge conflicts.
- When a pull request the person opened gets merge conflicts, its linked chat is sent a message asking the agent to resolve them, once per commit. Settings can turn it off.
- The chat host’s built-in browser opens beside a chat, in a sheet or in a tab of its own. I can point at an element or an area to comment on it, and the comment goes into the message with a picture. A page or a device can float over the chat or, in the desktop app, over other apps. Each tab says which chat it’s from. I can drag the browser or the devices from beside the chat to the topbar to show them in a tab, and the last place I chose for each is where every chat opens it.
- From Settings → Browser, I can import my own cookies from Chrome, Edge, Brave, Arc, Vivaldi, Opera, Helium, Chromium, Firefox, Zen or Safari on this computer into the built-in browser: I choose the browser, the profile and the sites, and it says that agents using the built-in browser can then act as me on those sites, as can devices I let operate rcode while it runs as a server. Importing and clearing need rcode's server off. Only my click in rcode's own window starts it, never an agent, a guest, a browser or another device. Cookie values and keys never reach the page or leave the browser's profile, cookies that can't be read are counted, and I can clear the browser's sign-ins.
- A chat that is done can be settled: it leaves the open chats for a Settled section at the bottom of the sidebar, always in view, and a list on its project's page. Chats settle on their own after a number of quiet days or as soon as all their pull requests are merged, which Settings can turn off. A new message brings one back.
- A prompt can be stashed from any chat or New chat with ⌘S (changeable in Settings), with its files, line comments, references and mode, which empties the composer. ⌘S in an empty composer brings back the only stashed prompt, or lists them. The list previews, searches, restores and deletes up to 100, kept after a restart. A restored prompt goes after what is already written, and its files stay readable after the chat they came from is deleted. Pasted keys are never stashed.
- Any chat can be snoozed from its menu: in an hour, this evening, tomorrow or next Monday morning, or a date and time the person picks. It leaves the open chats for a Snoozed section above Settled, along with chats snoozed until their plan limit resets, the first to come back first, and comes back to the open chats unread when its time comes, even one that passed while rcode was closed. It comes back sooner when the person writes in it, or when its agent needs an answer, finishes or fails. Snoozing never stops an agent, and a snoozed chat neither settles on its own nor loses its worktree.

### FR-CH-2 Switching agents

- Switch agents mid-thread, with a handoff summary passed to the new agent.
- "Ask another agent" asks a second agent for a second opinion on the same context.
- `/btw` asks a quick side question about a chat in a tab of its own, while its agent works or after, without interrupting it or adding to its conversation. The side chat takes everything a chat does, starts with the chat's model and access, stays out of the lists, and can be kept as a chat of its own.

### FR-CH-3 Chats in their own windows

- "Open in new window" (a chat's right-click menu, its tab's menu, the command palette) shows that chat alone in a native window of its own, which can go to another screen: its composer, workspace details and terminal.
- One window per chat: opening it again brings that window forward. The main window says the chat is open elsewhere and can bring it back. Closing the window, or "Return to main window", brings the chat back, and its agent goes on.
- Links to other chats and app-wide actions go to the main window. Closing the main window closes the chat windows.
- macOS app only to start; a browser has no other windows.

## 7. Orchestrator

### FR-OR-1 One orchestrator per project

Each project has a persistent orchestrator session that knows the project's memory, docs, repos and rstack rules.

### FR-OR-2 Two working modes

- **Orchestrator mode:** I describe the goal. The orchestrator plans, splits the work into tasks, picks an agent for each, runs them, checks the results and reports back.
- **Chat mode:** I talk to one agent directly. The orchestrator stays idle but still updates memory.
- I can switch modes at any time, and a chat can be promoted to an orchestrated task.

### FR-OR-3 Routing

- By default, routing follows the rstack `agent-orchestration` routing table: task type → model/provider → fallback → reasoning effort.
- The table can be edited per project. A model I name myself always overrides it.
- If neither the primary nor the fallback agent is available, the orchestrator asks me instead of improvising.

### FR-OR-4 Execution

- Independent tasks run in parallel, each in its own worktree. Dependent tasks run in sequence, with earlier results passed forward.
- Each delegate gets a structured brief: goal, context, success criteria, constraints and report format.
- The orchestrator reads diffs and test results before it calls a task done.
- A task board shows each task's status, the agent assigned, its branch, diff, logs and cost.

### FR-OR-5 Guardrails

- Never merge or push to protected branches without my approval.
- A global stop button interrupts all running agents.

### FR-OR-6 Tools that control rcode

- Every chat's agent gets rcode's own tools over a local MCP server. With them it hands tasks to agents of any provider, starts chats, and reads, messages and stops other chats.
- A task runs in a chat of its own, in the same folder or in a worktree. When it ends, its answer goes back to the agent that asked, which never has to poll.
- An agent can't give more access than it has, a task can't hand out other tasks, and a provider or model that isn't available is an error.
- The server only listens on this computer, and each session has its own token, which is never saved.
- Agents can open an iOS simulator or Android emulator, read its screen, take screenshots, tap, swipe, type, press buttons and open apps and links, while I watch it live beside the chat. Only one working agent has a device at a time, I can take it back at any moment, and a setting turns it off.
- Physical Android phones and tablets, over USB or paired over Wi-Fi with a code, show and take input like emulators. Agents reach one only after I allow it for that phone on this computer, only for a message I sent, know it only by a random id, and never shut it down, wipe it, uninstall from it or open its settings. With Full access, a shell command that could reach a phone with adb still asks first.
- With the same tools an agent also opens pages in the built-in browser, reads them, clicks, types and records a video. It only reaches the pages of its own chat, and never at a guest's request.

### FR-OR-7 Scheduled tasks

- An agent can schedule a prompt when I ask: once, at an interval, or daily on chosen days. It runs in a new chat each time or goes on in one chat.
- They run while rcode is open, or all the time with a server (FR-RM-2). Settings lists them with their next and last run, to pause, run now or delete.

### FR-OR-8 Durable workflows

- When I ask, an agent saves a workflow as ordered steps or async TypeScript. A step can run an agent with its own model and access, run a script saved in the project, ask for my approval or wait. A TypeScript workflow also supports branches, loops, parallel calls, questions with choices, typed agent results and pure checkpoints.
- I can edit and check a TypeScript definition on its workflow page. The run keeps the source it started with. It replays completed calls by stable name and pauses when the replay differs. The script runs in a bounded interpreter with deterministic time and randomness. All external effects use saved workflow steps, and approvals for project scripts show the exact command.
- It starts when I run it, on a schedule, on each new pull request that isn't from a fork, or on each request to one of its webhooks. A webhook's address is only shown to me, on the workflow's page, where I copy it or give it a new one. It works through T3 Connect from anywhere, or on remote access's port where that can be reached. A webhook can filter requests and say which ones are the same delivery, so a sender's retry starts one run. Its steps get the request with credentials in its headers, query and form fields left out, and an agent is told that what came from it is untrusted.
- Every step is saved before it starts and when it ends. After a restart, a run goes on from there: steps that ended aren't done again, and an agent goes on in its own chat.
- Something that failed is only tried again by itself when its step says that's safe. Otherwise the run pauses, and I resume or cancel it.
- Only I approve a step. No agent can approve or resume a run, and none gets more access through a workflow than it has.
- The Workflows page lists what waits for me first, then what is in progress, my workflows with everything their steps do, and the last runs with each step's result.
- They run while rcode is open, or all the time with a server (FR-RM-2). An interrupted project script pauses its run unless automatic retries are enabled.

### FR-OR-9 Outside agents

- Claude Code in a terminal, Codex, ChatGPT and other MCP apps can read and start rcode's chats over MCP, once I turn it on in Settings → Other apps. It's off by default.
- Each app signs in with OAuth: it registers itself, proves its sign-in with PKCE, and only goes back to the address it registered. A sign-in lasts 30 days, and only hashes of its tokens are kept. I can sign any app out at once.
- An app only gets in when I approve it inside rcode, or type a one-time code from rcode's Settings on its sign-in page. Reaching that page is never enough. I choose whether it may only read, or also start, message and stop chats with at most a given access.
- It lists projects, models and chats, reads and waits for chats, and starts, messages and stops them. It never hands out tasks, asks for secrets, uses devices, or changes MCP servers or workflows.
- What it starts or sends shows that app as the sender, doesn't count as asked by me, and can't hand out work. A chat that waits for my answer is reported as such, never answered. A retry with the same request id starts one chat.
- It's on this computer's own address, and from anywhere through T3 Connect's HTTPS tunnel. It's never offered on the local network without encryption.

## 8. rstack skills

### FR-RS-1 Auto-install

- On first run, and whenever updates come in, install the rstack skills into each agent's skill or instruction location on this machine. That includes `~/.claude/skills`, Codex's location, Cursor rules, Gemini and Grok equivalents, and `AGENTS.md` sections where needed.
- Source: the rstack repo, at a pinned version, with update checks.
- Settings → Skills adds skills from any Git repository. Each is installed on the computer and reaches every agent there is, and an agent that is set up later.
- Removing one takes it from the computer, from every agent and from the synced settings (FR-UI-3). Skills that rcode didn't add are listed, and never touched.
- Install, update and removal are all reversible. rcode keeps a manifest of every file it wrote.

### FR-RS-2 Preloaded in sessions

- New sessions and orchestrator briefs start with rstack loaded (for example, `rstack-mode` + `agent-orchestration`).
- Toggles: globally, per project, per session, and per individual skill.
- A skills panel lists installed skills, their version, their source, and where each is enabled.

## 9. Docs (Obsidian mirror)

### FR-DO-1 Vault

- Each project has a docs vault made of plain Markdown files on disk. There is also a global personal vault.
- Can open an **existing Obsidian vault** directly, reading and writing the same files with no import step.

### FR-DO-2 Obsidian features

- `[[wikilinks]]`, backlinks, a graph view, tags, YAML frontmatter, embeds (`![[note]]`), callouts, and daily notes.
- Live preview editing (CodeMirror 6), plus a command palette and quick switcher.
- The project knowledge graph shows features grouped by product area. A feature joins one chat's change records with its pull requests, and a pull request without a chat is a feature of its own. Markdown records contain file references and link their pull requests.
- Keep `.obsidian/` config untouched, and never break files that Obsidian can open.

### FR-DO-3 Agent access

- Agents can read and write docs. Agent edits show up as reviewable diffs.
- The orchestrator can write specs, ADRs and summaries into the vault.
- New sessions read the project knowledge index before exploring history and open relevant records as needed.

## 10. Memory

### FR-ME-1 Two scopes

- **Project memory:** decisions, conventions, architecture, open questions and status.
- **Personal memory:** my preferences, stack, working style and cross-project facts.

### FR-ME-2 Auto-update

- After every chat turn, orchestrated task or change request, a background memory pass reviews what happened and updates the relevant memory.
- Memory is stored as Markdown files in the vault (`/memory/project/*.md`, `/memory/me/*.md`). It is human-readable, editable and versioned in git.
- Every memory change is logged with its source (which chat or task) and can be undone.

### FR-ME-3 Injection

- Relevant memory is injected into each session's context. This happens through generated `AGENTS.md`/`CLAUDE.md` sections or the session's first context block.
- Agents can read memory only through retrieval. They never write directly; the memory pass does all writing.

### FR-ME-4 Controls

- Pause memory per project or globally, use "forget this", and run sessions in an incognito mode that writes no memory.
- Secrets (keys, tokens, `.env` values) are never written to memory.

## 11. Knowledge repo

### FR-KN-1 Storage

- A git-backed knowledge repo for each user, with one folder per project. It is local by default and can push to a private remote (GitHub, for example).
- The project change log publishes a compact index and one Markdown record per change to `.knowledge/` in the applicable folders. Each summary explains what changed and why. The index groups change records into features with their pull requests. Raw chat history, attachments and diffs stay local.
- An isolated background session summarizes new eligible turns. People can request or stop a backfill of past turns in Docs. Unsummarized changes have title-only records.

### FR-KN-2 Indexing and search

- Full-text and semantic search across the knowledge repo, the docs, the chats and the connected repos.
- Agents and the orchestrator can query it as a tool. The Docs graph searches change titles, product areas and summaries.

### FR-KN-3 Rules

- File-type and size limits, with an ignore list (`.rcodeignore`).
- Secret scanning before commit. Anything flagged is blocked and I'm warned.

## 12. Later (post-v1)

### FR-RM-1 Remote access from T3 Code's apps

- rcode speaks T3 Code's server protocol (orchestration version 2), so the T3 Code mobile and desktop apps work with it unchanged, on the local network or over Tailscale.
- It's off by default. Each device pairs with a one-time code, shown as a QR code, and can be removed at any time.
- From a paired device I can see projects and chats, follow replies live, start chats, send, queue and steer messages, attach images, answer permissions, questions and secret cards, stop agents, and rename, pin, settle, archive or delete chats.
- I can also open terminals in a chat, use git in its checkout (branches, worktrees, pull, commit, push and pull requests), and read the diffs of what isn't committed, of its branch and of one commit.
- A device never gets more than rcode has: only known projects, worktrees and models, and no credentials or scripts. A device that says what it needs as it pairs gets only that. One that doesn't, as T3 Code's mobile app, can do everything rcode offers, terminals included. A device paired to read changes nothing.
- I can switch a chat to plan mode and back from a device, and the desktop composer shows the same Plan. A plan the agent writes shows as T3 Code's plan card, and asking to implement it leaves plan mode.
- Images in replies show on the device: a message's images, and image files a reply names on this computer, inside the chat's folders. rcode only serves PNG, JPEG, GIF and WebP, through addresses that work for that device's connection only, for a few minutes, and never fetches an image from the internet for it.
- I can browse, search and read the files of a project's checkout from a device, and save one when the device may operate. Paths never leave the checkout, git's own files are never reached, and files git ignores can only be read or saved by a device that may use terminals.
- It works while rcode is open, or all the time with a server (FR-RM-2).
- With T3 Connect, the T3 Code apps signed in to my T3 Code account find this computer and reach it from anywhere, without pairing or a shared network. I sign in there or in Settings → Accounts, and signing in alone lets nobody in. It's off by default, has its own switch, and works from the app and from `rcode connect` on a computer without a screen. Turning it off takes this computer out of the account.
- With T3 Connect on, a switch of its own, "Notifications on your phone", has the T3 Code apps of my account tell me when an agent finishes, fails or needs an answer, even when they're closed, with T3 Code's push notifications and Live Activities. It's off by default and isn't synced. Only each chat's title, its project's name, the model and what the agent is doing go to T3, never messages, code, paths, commands or what a permission asks. Turning it off, or T3 Connect off, clears what the phones show. The same rules as the system notifications decide what counts (FR-AG-5).

### FR-RM-2 A real server

- rcode can run as a server: chats, queues, watches, schedules, tools and remote access go on without the app open, after it quits, and optionally from sign-in on.
- It's off by default. Turned on, the app is a window on that server. Agents go on while the window opens, closes, reloads or crashes, and nothing is sent twice.
- It can start on its own on macOS, Linux and Windows.
- `rcode serve` runs it on a computer without a screen, and `status`, `stop`, `pair` and `service` look after it.
- Only this user can reach it on this computer. Others need a pairing code (FR-RM-1, FR-RM-3).

### FR-RM-3 Several computers

- I pair rcode on one computer with rcode on another, with a one-time link, and can take that back at any time.
- An agent can hand a task to an agent on another computer. It works there on the commits its parent has, pushed or not, and its commits come back here as a branch.
- A chat can go on on another computer with its messages, files and work, uncommitted changes included. If anything fails on the way, it goes on where it was.
- I can open another computer’s chats in this window when rcode runs there as a server. The built-in browser runs on that host, so it can reach its local development servers and use its browser profile.
- I can add a macOS or Linux computer by its SSH host or alias, with suggestions from my SSH config. rcode uses my key or SSH agent and checks the host key. It starts or reuses a server, pairs it over a loopback forward and reconnects automatically. It never stops a server that runs there. If it installs rcode, it uses the checksummed published release of its own version, in my home folder, and says which versions are published when its own isn't. Closing rcode, even by force, or removing the computer ends the forward. SSH computers need macOS or Linux on both ends.
- Load balancing is off by default and is set on this computer. When several connected computers have a project's repository, I can balance new chats by free CPU and memory and give each computer a preference. A computer that's often offline is picked only when another suitable one isn't available. The composer shows the destination and lets me override it.
- A draft is only sent away by itself from a checkout on its default branch with nothing uncommitted, in progress or unpushed. Anything else, or an explicit checkout choice, keeps it here unless I choose another computer, and then the composer says what won't be there. If the chosen computer is unavailable before a send, rcode tells me it will send here. A chat sent away by itself works there in a worktree of its own, from the default branch's latest commit. After remote delivery starts, retrying can only use that destination, and I can bring the draft back once that computer says the chat didn't start, or I forgot that computer.
- Both computers need the same repository. No credentials, scripts or projects travel, a task never gets more access than the chat that handed it out, and a chat that moves keeps the access it had.

### FR-RM-4 In a browser

- With a server, I can use rcode itself from any browser on the local network, over Tailscale, through an SSH tunnel or behind my own HTTPS proxy, with the same pages as the app.
- A browser signs in with a one-time code or its link, stays signed in until it's away for 30 days, and can be removed at any time. The page never sees its session.
- It's never open to the internet by itself: rcode refuses public addresses.
- The chats are in one window or browser at a time. What needs the computer's screen only works in the app.
- I can use and annotate the host’s built-in browser. Open pages stay live as the engine and window hand over the chats. An authenticated WebSocket sends binary frames, pauses hidden views, and lets viewers acknowledge frames at their own pace.
- Browser access requires full operate rights. A paired window or web page can use the host browser’s existing sign-ins. Guests, webhooks, outside agents and read-only sessions have no access.

### FR-RM-5 Guest links

- I can share one chat with a teammate in their browser, from the chat's menu, its tab or the command palette. The link works in one browser and ends after 24 hours, when I stop sharing, archive or delete the chat, or make a new link.
- The guest follows that chat live (messages, reasoning, plans, tool output and images) and can write messages with up to 4 files, 10 MB a message and 20 MB waiting.
- A guest's message waits in the chat, marked in the sidebar, until I send it to the agent or dismiss it. Nothing of a guest's reaches an agent, a queue or a tool without that click, and the agent is told it comes from a guest.
- Guests see nothing else: no other chats, projects, diffs, files, terminals or settings, and can't change the model or access or answer what the agent asks.
- Settings → Remote access lists what is shared, to stop it.
- It opens through T3 Connect from anywhere over HTTPS, or over Tailscale or the local network when remote access is on.

### Still to come

- A hosted page at `code.jralvarenga.com` that connects to my computers.
- MCP servers for one project only (FR-AG-6 covers every chat).

## 13. Mascot and look and feel

### FR-UI-1 Cat mascot

- An **original pixel-art cat** in the same spirit as Claude Code's terminal look: small, blocky, warm and a little playful.
- It must be original art and must not trace or recolor Claude's own mascot.
- States: idle, thinking, working (paws typing), waiting for approval, success, error, sleeping. It appears in the sidebar, empty states, the loading screen and the app icon.
- It can be turned off.

### FR-UI-2 Visual style

- A terminal-inspired, calm interface: monospace accents, a warm neutral palette, dark and light themes.
- Keyboard-first, with shortcuts for every main action and a command palette (⌘K) that finds chats, messages, projects, pull requests and actions.
- Settings → Keyboard lists every shortcut by group and place, with a search. Each can get new keys, none, or its defaults again. Keys that can't work there are refused, and keys another shortcut in the same place has are offered to move. The macOS menu bar shows and uses the chosen keys. They sync with the settings (FR-UI-3).
- Settings → Appearance has light, dark or system, and color themes: rcode's own and a few built in, each with a light and a dark side. The person can copy any into one of their own, name it, change its background, text and accent for each side, see it live, and is warned about text that is hard to read (WCAG AA). Themes can be shared as JSON. Every part of the app follows the theme: the sidebar, terminals, diffs, charts and the pages agents render. Themes sync with the settings (FR-UI-3).

### FR-UI-3 Settings sync

- Settings can live in a `settings.json` in any remote Git repository. rcode fetches it and pushes what changes, so every connected computer has the same settings.
- Settings offers three choices: don't sync, connect a repository, or create one.
- It syncs without saying so: no progress, no "synced" messages.
- Projects sync too, by the Git remote of their folders, and each one can be left out. A project or repository that isn't on a computer is listed there, to fetch when the person wants. A folder without a remote isn't included, and rcode says that it isn't available elsewhere.
- Skills sync by their repository and commit. One added or updated on another computer is installed only after the person allows it, and one removed there is removed here.
- A project's script that was written on another computer runs only after the person allows it.
- Permissions, credentials, MCP servers and paths never sync. Where 1Password keeps an issue tracker's key does, when the person offers it (FR-IS-1).

## 14. Non-functional requirements

| ID    | Requirement                                                                                              |
| ----- | -------------------------------------------------------------------------------------------------------- |
| NFR-1 | Local-first: everything works offline except the agent calls themselves                                  |
| NFR-2 | Restart-safe: sessions, tasks and the orchestrator recover after a crash or restart without losing state |
| NFR-3 | Performance: streaming stays smooth with 5+ parallel agents, and the app starts in under 2 s             |
| NFR-4 | Security: no telemetry by default, secrets kept in the OS keychain, every agent action logged            |
| NFR-5 | Distribution: signed and notarized macOS builds, auto-update through Tauri updater                       |
| NFR-6 | Extensibility: a new agent provider can be added by implementing the adapter interface only              |
| NFR-7 | Open source (license to be decided; MIT or Apache 2.0 both work with borrowed code)                      |

## 15. Data model (sketch)

- **Project**: id, name, repos[], vaultPath, settings, routingTable
- **Repo**: id, projectId, path, remoteUrl, defaultBranch
- **Chat**: id, projectId?, agent, model, mode (chat | orchestrator), messages[]
- **Task**: id, projectId, parentTaskId?, brief, agent, model, effort, worktree, branch, status, result, cost
- **MemoryEntry**: file, scope (project | me), sourceRef, createdAt
- **KnowledgeItem**: path, projectId, sourceRef, hash, indexedAt
- **Skill**: name, version, source, installedTargets[], enabled scopes

## 16. Milestones

1. **M1 Shell:** Tauri + Router app, sidecar, Claude Code over ACP streaming into a chat, permissions, saved chats.
2. **M2 Projects:** projects, repo connection, worktrees, diff view, terminal, all five agents with health checks.
3. **M3 rstack + Docs:** skills auto-install and toggles, Obsidian-compatible vault.
4. **M4 Memory + Knowledge:** memory pass, knowledge repo, search.
5. **M5 Orchestrator:** planning, routing table, parallel tasks, task board.
6. **M6 Polish:** cat mascot, themes, signing, auto-update, public release.

## 17. Open questions

- Which domain: `code.` or `work.`?
- Should the knowledge repo include whole connected repos, or only attachments, docs and transcripts?
- Should the memory pass run on a cheap model (for example, Haiku) or on the project's own agent?
- Should orchestrator approvals be per task or per plan?
- License: MIT or Apache 2.0?
- In the background (FR-AG-5), should an agent waiting for approval time out and stop after a while? For now it keeps the app alive indefinitely, without keeping the computer awake.
