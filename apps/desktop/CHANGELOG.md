# desktop

## 0.3.0

### Minor Changes

- d1281ec: Comment on a whole pull request from its Overview, open or merged. Comments on issues and pull requests can take files: choose, paste or drop them anywhere on the page. GitHub and Origin take images and videos, Bitbucket takes images, and GitLab, Linear, Jira (except service desks), ClickUp, Forgejo and Gitea take any file.

### Patch Changes

- 929c087: Files for a comment on a Linear issue of another workspace, or for a Jira comment that can't be sent, aren't uploaded anymore. Screen readers no longer hear the icons of a button that don't show.
- 3d7185d: Pasting text and a file together in a comment keeps both. Files can also be sent when the path of the computer's temporary folder has a character like `#` or `@`.
- a2b0677: rcode for macOS needs a Mac with Apple Silicon (M1 or newer). There is no Intel version, and the landing page says so.
- 7113dd2: The sidebar lists all chats together by default, instead of under their projects: the pinned first, then those at work, then the rest, the latest first. To see them by project, right-click the sidebar or go to Settings → Appearance. If you already chose By project, choose it again after this update.

## 0.2.0

### Minor Changes

- 36698c0: Settings → Storage can delete old tool calls once chat history passes 1 GB: the thinking and tool calls of chats without activity for 30 days, and of subagents and tasks after 2 days. It's off unless you turn it on, and what you wrote, answers, plans and changed files always stay. Chat history also gives free space back to the disk by itself, after one Compact for histories made before this version.
- 8b4f0ac: The first release of rcode, a desktop app for macOS, Windows and Linux that runs the coding agents you already pay for in one place.
  - **Agents:** chat with Claude Code, Codex, Grok Build, OpenCode, GitHub Copilot, Pi, Kiro, fx, Muse, Antigravity and Gemini through their own CLIs, with your own sign-ins or API keys. Switch agents in the middle of a chat, or send one message to several models.
  - **Chats:** every chat is saved and goes on after a restart. Plan first, queue or steer with follow-ups, ask side questions, comment on lines of a diff, and undo a reply or rewind to before a message. Bring in the conversations your agents had outside of rcode.
  - **Projects:** give chats git worktrees of their own, use the built-in terminal, and commit, push and open pull requests without leaving the chat.
  - **Pull requests and issues:** read, review and merge pull requests from GitHub, GitLab, Bitbucket, Origin, Azure DevOps, Forgejo and Gitea. Follow issues from GitHub, GitLab, Linear, Jira, ClickUp and Azure DevOps, and start work from them.
  - **Agents working together:** agents hand tasks to each other, wait for checks and reviews, run on a schedule, and follow workflows that stop for your approval.
  - **Browser and devices:** share a real browser with your agents, and let them use iOS simulators and Android devices.
  - **From anywhere:** keep chats going in a server, open rcode in a browser, use it from T3 Code's apps, hand work to your other computers, or share one chat with a guest.
  - **Yours:** themes, shortcuts, skills and MCP servers for every agent, settings that sync through your own Git repository, and a cat on the composer.
- 35504b8: Main buttons stay black, or white in the dark, in every color theme. A theme’s accent now colors links and selected text in terminals and the composer instead.
- 654ca4e: Agents can find your other chats, by title or by what was said, and read them whole, including the commands and file changes. Type `@` and a word of a chat's title to name it in a message, and click it there to open it. Agents working on a task can read chats too.
- 8b4f0ac: Remove the Docs page and the knowledge feature: the graphs of each project, the summaries written after every reply, and the `.knowledge/` folders rcode wrote in repositories. The folders already there stay, and you can delete them. If you used a build from before the first release, it can't open your chats anymore once this version has.
- f91ad2b: The sidebar lists chats under their projects. To see them all in one list again, right-click the sidebar or go to Settings → Appearance. That right-click menu also changes light or dark, the color theme and the mascot, and hides the sidebar.

### Patch Changes

- 67f0dbb: rcode starts faster and stays smoother: typing no longer re-sorts or redraws the sidebar, a streaming reply no longer redraws the messages before it, long replies with code are read faster, and moving through the ⌘K palette and the / and $ menus stays quick with hundreds of results. Settings, Usage, the palette, pages and formulas load when they're first needed, without a flash.
- 2e876bb: With Full access, rcode also asks before an agent opens your issue tracker keys, the secrets you typed for an agent, or the sign-ins Gemini keeps while it uses a saved key.
- 29e748b: rcode uses less of the computer while it waits and while agents write. What only shows on screen stops reading while another app is in front, and reads again when you come back. The Terminals page reads every terminal on the computer only while it's open, and the terminal drawer reads only rcode's own. Checkouts are read when an agent changes them instead of every 15 seconds, long replies are saved less often while they're written, searching chats no longer holds up saving them, the Usage dialog reads only what was added to a transcript, and the cat holds still while rcode isn't in front.
- f43f973: A workflow goes on right away when one of its scripts ends quickly, instead of now and then sitting still for a moment. One whose TypeScript runs for too long always says so, and doesn't get in the way of the next.
