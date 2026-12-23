# Design

The design system is implemented in [packages/ui/src/styles/globals.css](packages/ui/src/styles/globals.css) (tokens and theme), [packages/ui/src/components](packages/ui/src/components) (shadcn components) and [apps/desktop/src/components/theme-provider.tsx](apps/desktop/src/components/theme-provider.tsx) (light/dark switching). The current tokens are the shadcn `neutral` defaults from the template; the direction below is where they need to go (spec §13, [docs/requirements.md](docs/requirements.md)).

## Direction

- **Product:** a desktop command center where one developer runs and supervises several coding agents at once: chats, diffs, terminals, task boards, docs.
- **Audience:** Rigo, a developer who lives in the terminal and keyboard, running 5+ agents in parallel.
- **Feeling:** calm, focused, terminal-inspired. The interface should feel like a well-kept terminal with good manners: quiet surfaces, dense but readable information, and nothing shouting while agents work. Warm, not clinical.
- **Keyboard-first:** every main action has a shortcut, and ⌘K opens a command palette that reaches everything (FR-UI-2).
- **Not a full IDE:** editors, terminals and diffs serve the agent workflow; they don't compete with VS Code.

## Signature

**An original pixel-art cat** (FR-UI-1): small, blocky, warm and a little playful, in the spirit of a terminal mascot. It must be original art and must never trace or recolor Claude's mascot.

- States: idle, thinking, working (paws typing), waiting for approval, success, error, sleeping. Its state mirrors the agent or app state it sits next to.
- Appears in: the sidebar, empty states, the loading screen and the app icon. Nowhere else, so it stays special.
- Can be turned off in settings. When it's off, the UI still communicates every state through text and icons.

Monospace accents support the signature; keep everything else restrained.

## Colors

All colors are semantic tokens defined as `oklch` CSS variables in `globals.css` (`:root` for light, `.dark` for dark) and exposed to Tailwind as `bg-*`, `text-*`, `border-*` through `@theme inline`. Never use hex values or raw Tailwind palette colors in components.

| Token                                                 | Light                                                   | Dark                                                                 | Purpose                                    |
| ----------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------ |
| `background` / `foreground`                           | `oklch(1 0 0)` / `oklch(0.145 0 0)`                     | `oklch(0.145 0 0)` / `oklch(0.985 0 0)`                              | App surface and default text               |
| `card` / `card-foreground`                            | `oklch(1 0 0)` / `oklch(0.145 0 0)`                     | `oklch(0.205 0 0)` / `oklch(0.985 0 0)`                              | Raised panels, chat cards, tool-call cards |
| `popover` / `popover-foreground`                      | same as card                                            | same as card                                                         | Menus, palette, tooltips                   |
| `primary` / `primary-foreground`                      | `oklch(0.205 0 0)` / `oklch(0.985 0 0)`                 | `oklch(0.922 0 0)` / `oklch(0.205 0 0)`                              | Main actions                               |
| `secondary` / `secondary-foreground`                  | `oklch(0.97 0 0)` / `oklch(0.205 0 0)`                  | `oklch(0.269 0 0)` / `oklch(0.985 0 0)`                              | Secondary actions                          |
| `muted` / `muted-foreground`                          | `oklch(0.97 0 0)` / `oklch(0.556 0 0)`                  | `oklch(0.269 0 0)` / `oklch(0.708 0 0)`                              | Quiet surfaces, metadata, timestamps       |
| `accent` / `accent-foreground`                        | `oklch(0.97 0 0)` / `oklch(0.205 0 0)`                  | `oklch(0.269 0 0)` / `oklch(0.985 0 0)`                              | Hover and selected rows                    |
| `destructive`                                         | `oklch(0.577 0.245 27.325)`                             | `oklch(0.704 0.191 22.216)`                                          | Danger: errors, delete, stop agents        |
| `border` / `input`                                    | `oklch(0.922 0 0)`                                      | `oklch(1 0 0 / 10%)` / `oklch(1 0 0 / 15%)`                          | Hairline dividers and input outlines       |
| `ring`                                                | `oklch(0.708 0 0)`                                      | `oklch(0.556 0 0)`                                                   | Focus rings                                |
| `chart-1`…`chart-5`                                   | grey ramp `0.87` → `0.269`                              | same                                                                 | Usage and cost charts                      |
| `usage-codex` / `usage-claude` / `usage-grok`         | green, orange, violet                                   | lighter versions of the same                                         | Usage provider dots and stacked bars       |
| `usage`                                               | `oklch(0.55 0.16 250)`                                  | `oklch(0.72 0.15 245)`                                               | Usage ring in the composer                 |
| `link`                                                | `oklch(0.5 0.17 250)`                                   | `oklch(0.74 0.16 245)`                                               | Inline external links                      |
| `warning`                                             | `oklch(0.55 0.13 65)`                                   | `oklch(0.78 0.15 70)`                                                | Running out: usage from 75%                |
| `success`                                             | `oklch(0.52 0.13 155)`                                  | `oklch(0.76 0.15 155)`                                               | Added lines, finished steps                |
| `working`                                             | `oklch(0.68 0.15 85)`                                   | `oklch(0.86 0.17 92)`                                                | A chat whose agent works                   |
| `question`                                            | `oklch(0.53 0.2 278)`                                   | `oklch(0.62 0.17 278)`                                               | A chat that waits for an answer            |
| `context-1`…`context-4`                               | blue, orange, green, amber                              | lighter versions of the same                                         | Parts of the context bar                   |
| `sidebar` (browser fallback)                          | `oklch(0.965 0 0)`                                      | `oklch(0.205 0 0)`                                                   | Window surface behind the sidebar          |
| `sidebar` (macOS Tauri, `[data-tauri]`)               | `oklch(1 0 0 / 18%)`                                    | `oklch(0.145 0 0 / 25%)`                                             | Tint over the native vibrancy              |
| `sidebar-accent`                                      | `oklch(0.145 0 0 / 7%)`                                 | `oklch(1 0 0 / 9%)`                                                  | Frosted active pill (hover at 60% of it)   |
| `sidebar-border`                                      | `oklch(0.145 0 0 / 10%)`                                | `oklch(1 0 0 / 10%)`                                                 | Sidebar/workspace divider                  |
| other `sidebar-*`                                     | sidebar variants of the above                           | `sidebar-primary` is blue `oklch(0.488 0.243 264.376)`               | Project sidebar                            |
| `nav-new-chat`, `nav-projects`, `nav-docs`, `nav-prs` | warm amber, azure, emerald, violet (`oklch` ~0.54–0.62) | lighter warm amber, sky, mint-emerald, lavender (`oklch` ~0.72–0.76) | Primary sidebar nav icons                  |
| `project-gray`…`project-red`                          | nine hues, `oklch` ~0.50–0.65                           | the same hues, ~0.69–0.79                                            | Project icons                              |

Rules:

- `destructive` is the danger token and `warning` marks something running out, or full access. A chat that waits for the person uses `question`.
- `success` is for added lines and finished steps. Other success states use `primary`.
- Never use color alone for status: pair it with an icon, a label or the mascot's state, so agent status (running, waiting for approval, failed, done) reads in grayscale.
- Borders stay hairline (`border`); no heavy borders unless a design needs them.
- Sidebar accent and border tokens are translucent so the same values read over native vibrancy, whatever the wallpaper, and over the opaque browser fallback.
- No gradient-heavy palettes.
- Agent and code host brand marks, website favicons, and images a project takes from its files can keep their own colors. Monochrome brand assets render through a CSS mask in `currentColor`.

## Typography

- **Display and body:** Geist Variable (`--font-sans`, `--font-heading`), loaded from `@fontsource-variable/geist`.
- **Utility (monospace):** used for code, diffs, terminal output, branch names, model ids, token counts and keyboard hints. No mono font is loaded yet, so `font-mono` falls back to the system monospace stack (see Open questions).
- **Size:** base text is 16px. Use smaller sizes only for dense metadata (timestamps, token counts), never for chat content.
- **Weights:** normal, medium and bold only. Never semibold or black.
- Never use all caps with wide letter spacing unless Rigo asks for it.

## Spacing and layout

- Tailwind's default 4px spacing scale. Radius base `--radius: 0.625rem`, with `sm`/`md`/`lg`/`xl`… derived from it in `@theme inline`.
- One master layout for the desktop window: a project sidebar (projects and their recent chats, FR-PR-1) plus a main workspace that holds chat, file tree + editor, diff and terminal panels (FR-PR-3). Page-specific layouts are exceptions to this layout, not new layouts.
- This is a desktop-first product. The window opens at 1292×788 and can shrink to 800×600 (`width`/`height` and `minWidth`/`minHeight` in `tauri.conf.json`). Design for the default size first, check the minimum, then larger windows. Panels resize instead of wrapping.
- Use flex first, grid second. No horizontal scrolling except inside code, diff and terminal views.

## Scrolling

Every scroll container fades its edges with shadcn's [`scroll-fade`](https://ui.shadcn.com/docs/utils/scroll-fade), which ships in `shadcn/tailwind.css`. There are no exceptions for new UI.

- Put `scroll-fade` on the element that has `overflow-y-auto` or `overflow-auto`, and `scroll-fade-x` on one that only scrolls sideways. A list that fits shows no fade, so add it without checking.
- The fade masks the whole element, including its background, border, shadow and blur. Put those on a wrapper with `overflow-hidden`, and `scroll-fade` on a plain scroller inside it.
- `PopoverContent`, `DropdownMenuContent`, `DropdownMenuSubContent`, `SidebarContent`, `InputGroupTextarea` and `AttachmentGroup` already do this. Dialogs and sheets don't scroll by themselves: add an inner scroller.
- `Textarea` has its own border, so one that can scroll goes in an `InputGroup` as `InputGroupTextarea`.
- Adjust the depth with `scroll-fade-<number>`. Never hand-write a `mask-*` fade.

## Components

Every UI primitive and component comes from **shadcn**, installed with `bunx shadcn@latest add <component> -c apps/desktop` into `packages/ui/src/components` (style `ui-sdk-vega`, base color `neutral`, lucide icons, built on `@ui-sdk/react`). Check shadcn before building anything. Only rcode-specific pieces with no shadcn equivalent are custom, and those are composed from shadcn primitives.

Installed today:

- **Button** ([button.tsx](packages/ui/src/components/button.tsx)): variants `default`, `outline`, `secondary`, `ghost`, `destructive`, `link`; sizes `default`, `xs`, `sm`, `lg`, `icon`, `icon-xs`, `icon-sm`, `icon-lg`.
- **Avatar** ([avatar.tsx](packages/ui/src/components/avatar.tsx)), **Tooltip** ([tooltip.tsx](packages/ui/src/components/tooltip.tsx)), **Kbd** ([kbd.tsx](packages/ui/src/components/kbd.tsx)).
- **Sidebar** ([sidebar.tsx](packages/ui/src/components/sidebar.tsx)) with its dependencies **Sheet**, **Separator**, **Input**, **Skeleton** and the `use-mobile` hook ([packages/ui/src/hooks](packages/ui/src/hooks)). It owns the collapsed state and the `⌘B` shortcut. Deliberate edits from upstream: `scroll-fade` on `SidebarContent`, redundant hook dependencies removed and a `biome-ignore` on its cookie write (for Biome), plus `300ms` GPU-composited `translate`/`opacity` (and a subtle floating-card scale) with `motion-reduce:transition-none` replacing the default `200ms ease-linear` `left` slide. The gap's `width` and the container's slide both use `ease-panel` so the workspace edge and the sidebar move in lockstep.
- **Collapsible** ([collapsible.tsx](packages/ui/src/components/collapsible.tsx)), unedited. The trigger carries `data-open` / `data-closed`; the panel exposes `--collapsible-panel-height` and `data-starting-style` / `data-ending-style` for height transitions.
- **DropdownMenu** ([dropdown-menu.tsx](packages/ui/src/components/dropdown-menu.tsx)). Deliberate edits from upstream: removed `animate-none!`, kept the translucent `bg-popover/70` `backdrop-blur-xl` surface, used `rounded-xl` / `rounded-lg` concentric corners matching the `rounded-lg` sidebar rows, proper `data-highlighted` hover styles, an inner `scroll-fade` scroller that owns the `p-1.5` padding, and `200ms ease-in-out` `data-starting-style` / `data-ending-style` transitions (`opacity`, `scale`, `translate`) with `motion-reduce:transition-none`.
- **ContextMenu** ([context-menu.tsx](packages/ui/src/components/context-menu.tsx)). Deliberate edit from upstream: it's DropdownMenu's code opened by a right-click, so both look the same. Change them together. Icons of submenu rows are muted too.
- **AlertDialog** ([alert-dialog.tsx](packages/ui/src/components/alert-dialog.tsx)) unedited. Use it before anything that can't be undone, and say what will be lost.
- **Input** ([input.tsx](packages/ui/src/components/input.tsx)) uses a focus-visible border and ring. **Textarea** ([textarea.tsx](packages/ui/src/components/textarea.tsx)) uses the caret as its focus cue. Invalid state still uses the destructive ring.
- **Popover** ([popover.tsx](packages/ui/src/components/popover.tsx)). Deliberate edits from upstream: translucent `bg-popover/70` `backdrop-blur-xl`, `max-h-(--available-height)` with an inner `scroll-fade` scroller, and the same `200ms` starting/ending style transitions as DropdownMenu.
- **HoverCard** ([hover-card.tsx](packages/ui/src/components/hover-card.tsx)) unedited, and **Progress** ([progress.tsx](packages/ui/src/components/progress.tsx)). Progress, **Spinner** and **Trace** only add `motion-reduce` classes to the upstream version. `delay` and `closeDelay` go on `HoverCard`, not on its trigger as in shadcn's docs.
- **Chat:** [Input Group](packages/ui/src/components/input-group.tsx), [Textarea](packages/ui/src/components/textarea.tsx), [Attachment](packages/ui/src/components/attachment.tsx), [Dialog](packages/ui/src/components/dialog.tsx), [Message](packages/ui/src/components/message.tsx), and [Bubble](packages/ui/src/components/bubble.tsx). Prompt Input follows shadcn’s documented composition. Input Group has targeted Biome suppressions for the upstream group roles and the addon’s click-to-focus behavior. Deliberate edits: `InputGroupTextarea` has `scroll-fade`, and focusing the inner control does not draw a ring or change the group border.

## Home

[Home](apps/desktop/src/pages/home-page.tsx) is the first page: a quiet, editorial column (`max-w-[920px]`, `gap-12`) that scrolls with `scroll-fade`, over a composer pill pinned to the bottom. No cards, no section icons, and color is kept for status, always with its icon or label.

- **Header:** the date in muted `text-sm`, then one `text-3xl` sentence about the agents ("2 chats need your answer, and 2 agents are working."), muted except for the figures. With nothing going on it says "All quiet. Start something below."
- **Sections** share [HomeSection](apps/desktop/src/components/home/home-section.tsx): a `text-sm font-medium` title over a hairline, with quiet text or a ghost action at the other end. Rows are separated by `divide-border/60` hairlines and hover to `bg-muted/60`. An empty section is one muted sentence.
- **Agents** and **Plan left** sit side by side from a 720px container (`1fr` and `16rem`), stacked below it. Agents lists the chats waiting for an answer first, then the working ones, with the sidebar's status icon, the project glyph and mono branch (from 560px) and a mono relative time; six show, then a count. Plan left gives each signed-in agent a row per window: a mono short name (`5h`, `Week`), a 4px `primary` bar of what is left that turns `warning` and `destructive` like the composer ring, and the share in mono. The reset time is in the row's tooltip. **Details** opens the Usage dialog.
- **Contributions** runs full width: one summary line with the figures in `foreground`, then one square per day of the past year in `primary` at GitHub's quartiles (empty days `foreground/6%`, then 30, 55, 80 and 100%), 2px apart with 2px corners, today outlined. Squares never shrink below 10px: a narrow window shows the latest weeks that fit. Pointing at a square names the day below the grid. The grid is one tab stop: focus starts on today, and the arrow keys, Home and End move from day to day and name each one the same way. The year fills in left to right on its first showing (`animate-appear`, 6ms per week).
- **Pull requests** runs full width: state icon, title, mono `owner/repo#number` (from 560px) and time, which turns into an arrow on hover; a click opens it in the browser.
- **Composer pill:** the docked composer with "Start a conversation". Typing fades the page out (150ms, 8px up, a slight blur), then New chat opens and its composer travels from the pill's place while growing from the pill into the full composer over the send timing (420ms); the greeting and setup row come in behind it. Reduced motion goes straight there.

## New chat

- [New chat](apps/desktop/src/pages/chat-page.tsx) centers a 640px-wide column slightly above the workspace midpoint. Quiet project and monospaced branch controls (`text-xs`, `h-6`, 12px icons) sit below the composer, with the [access picker](apps/desktop/src/components/chat/access-picker.tsx) and usage ring at the other end. The [workspace picker](apps/desktop/src/components/chat/workspace-picker.tsx) lists recent folders, **No project** and **Open folder…**; the branch control only shows for a git folder. Above the composer, a centered `text-4xl` `h1` greets with a short line ([greetings.ts](apps/desktop/src/lib/chat/greetings.ts)) that changes on every visit and never repeats twice in a row. The [branch picker](apps/desktop/src/components/chat/branch-picker.tsx) opens a translucent searchable popover with a fixed-row virtualized list for repositories with thousands of branches, match highlighting, a footer action to copy the highlighted branch, and inline branch creation. This screen has no starter prompts or mascot.
- The [composer](apps/desktop/src/components/chat/prompt-composer.tsx) uses a `bg-card` surface, a hairline `ring-input`, rounded corners, and a 16px textarea. Its toolbar has the attachment picker on the left and model, dictation and send controls on the right. Dictation and empty-draft voice are visibly present but unavailable. The round end button stays one element: over 200ms its icon turns into the send arrow when there is a draft, and into stop while the agent works and there isn't one.
- The [model picker](apps/desktop/src/components/chat/model-picker.tsx) opens a three-pane popover: agent filter, searchable models, and reasoning effort. The panel keeps one height, so it doesn't jump between providers, and only the lists scroll. Set its height on `PopoverContent`: the component library registers `--available-height` as a property that children don't inherit. Search matches every word in any order. A provider without models says why and links to Settings. Favorites stay in memory for the session. `⌘1`–`⌘9` select a visible model while it is open.
- The [usage ring](apps/desktop/src/components/chat/usage-control.tsx) sits outside the composer, at the right end of the row below it, and stays there when the setup controls fade after the first send. It fills with the `usage` token up to whichever is closest to full, the context window or a plan limit, and turns `warning` from 75% and `destructive` from 90%. Hover or focus opens a card. Its context row shows the percentage used on the left, tokens on the right, and a bar split by what fills the window (`context-1`…`context-4`, then grey), each part named on hover. The chosen agent's limits follow, without a heading, each with its percentage and reset time. A number no CLI reported is explained in words, never shown as zero use.
- Dropped or pasted files appear above the textarea. A file drag shows a ring and drop prompt on the composer alone. Images are 96×64 cover thumbnails, other files are compact chips, and removal appears on hover or focus. Clicking a thumbnail or chip opens a bounded preview dialog and closing returns focus to the trigger.
- Sending is one 420ms movement of the real elements ([motion.ts](apps/desktop/src/lib/chat/motion.ts), [use-send-motion.ts](apps/desktop/src/hooks/chat/use-send-motion.ts)): the message leaves the composer from where it was typed, earlier messages move up to make room, and the agent's reply comes in after. On the first send the composer also folds and travels to the bottom while the greeting and setup controls fade. Sending again halfway continues from the current positions. Reduced motion skips all of it. The docked follow-up is a single pill: attach, `Send follow-up`, model, dictation, and send on one row. Files or a wrapped draft smoothly animate it into the stacked composer over 240ms and fold it back to the pill when cleared. The thread scrolls independently above it. User messages are right-aligned muted bubbles; replies are left-aligned without one.
- Brand marks for Claude, Gemini and Antigravity keep their original colors. OpenAI and Grok are `currentColor` masks so the same artwork works in both themes. Antigravity stays at its native size.

### Conversation

- **Position:** a sent message settles near the top and its reply grows below, so nothing moves while reading. Past the bottom edge the view follows, until the reader scrolls away; a round button brings it back. `MessageScroller` owns the scroll position and measures rows, so animate what is inside a row, never the row.
- **Outline** ([chat-outline.tsx](apps/desktop/src/components/chat/chat-outline.tsx)): from two messages on, a column of short ticks sits at the thread's left edge, one per message. Messages in view have brighter ticks. Pointing at or focusing one magnifies it like a dock: it grows to 3× and its three neighbors on each side grow less with distance, over 200ms `ease-panel` (`scale`, so nothing reflows). A translucent card to its right shows the message's first line (or its files) and the start of the reply as plain text; clicking scrolls to it.
- **Reply order:** what the agent said and did, in order, without cards. The first reply names its model.
- **Checkpoint** ([model-checkpoint.tsx](apps/desktop/src/components/chat/model-checkpoint.tsx)): a separator above the first message sent to another model, following shadcn's [Checkpoint](https://ui.shadcn.com/docs/ai-elements/base/checkpoint). It names the model that takes over. **Restore** goes back to before that message, and asks first because it can't be undone. It never touches files.
- **Work** ([activity-block.tsx](apps/desktop/src/components/chat/reply/activity-block.tsx)) between two texts is one `Trace`: live rows while it happens, then a single line such as "Read 3 files, ran a command +12 −3 8s". A command shows its output by itself only after a second, in a short box, so quick ones don't flash. The label says "Waiting for you" when it is.
- **Videos** ([chat-video.tsx](apps/desktop/src/components/chat/reply/chat-video.tsx)): a video an agent saved on this computer is a `rounded-xl` card in the reply, at the video's own shape and at most 320px tall, on `bg-muted` with a hairline `ring-foreground/10`. Its first frame shows under a frosted play button, with the name and a monospaced length on a `background` scrim at the bottom. Pointing at it plays it silently in a loop and fades the play button; leaving rewinds it. A click opens a dialog that is only the video, as large as the window allows: no title, padding or border, with sound and the player's own controls, and a frosted close button that shows while the pointer is over it (Escape or a click outside closes it too). One that can't be found stays a link to its file. Reduced motion skips the silent preview.
- **Tasks** ([plan-block.tsx](apps/desktop/src/components/chat/reply/plan-block.tsx)): the agent's own task list (Claude `TodoWrite`/`TaskCreate`/`TaskUpdate`, Codex plan updates, ACP plans) is one bordered `rounded-xl` card in the reply, updated in place. It starts with the plan's explanation when the agent gives one (Codex does), then a `Tasks` row with `done of total`, then the tasks: done is a filled `muted-foreground` check with muted text, the current one is the sidebar's turning dotted `working` ring ([working-ring.tsx](apps/desktop/src/components/working-ring.tsx); a plain circle once the reply stopped) with `foreground` text, and the rest are dashed circles with muted text. Changes animate like the sidebar's status icon, over 250ms `ease-panel`, and folding takes 300ms like the other traces: a dashed circle fades into the ring, a disc grows to fill the ring when the task is done and its check is drawn, the text brightens or dims, and new tasks rise in 4px. When every task is done it folds into a "Finished N tasks" trace line that opens it again: after 1.2s if it finished just now, at once if it was already finished. One a stopped reply left unfinished stays open, with a `Tasks, N of M done` line that folds it. Reduced motion skips all of it.
- **Movement:** things above the text being read never fold by themselves. Work folds as the next text starts, and a plan folds with its last step.
- **Text effect:** only the text an agent is writing, its replies and thoughts, rises out of a blur word by word as it streams. It's Magic UI's [Text Animate](https://magicui.design/docs/components/text-animate) ("blur in up") through Streamdown ([markdown.tsx](apps/desktop/src/components/chat/reply/markdown.tsx)). Never use it on labels, icons, cards or anything else.
- **Changes** ([reply-changes.tsx](apps/desktop/src/components/chat/reply/reply-changes.tsx)): a finished reply that touched files ends with one bordered card. One file is a single row; more get a summary above them, and a small bar that compares their sizes. Five show at first. A row opens its diff in place, 12 lines at first, without a scroller of its own. **Undo** asks in a strip that says what will happen, and the card stays afterwards as "put back".
- **Diffs** ([diff-lines.tsx](apps/desktop/src/components/chat/reply/diff-lines.tsx)): syntax colors, the new file's line numbers, and a sign and a faint tint only on the lines that changed. A new or deleted file has neither, since marking every line says nothing. A dashed line stands for unchanged lines left out.
- **References** ([markdown-link.tsx](apps/desktop/src/components/chat/reply/markdown-link.tsx), [reply-sources.tsx](apps/desktop/src/components/chat/reply/reply-sources.tsx)): external links use inline blue text with the forge logo or website favicon. Bare addresses show a compact label such as `PR #9`, `owner/repo` or `chatgpt.com/codex`. Citation markers use the site's name when there is no forge label. Descriptive link text stays intact, and hover reveals the full address. The Sources list uses the same icons. Public website icons come from DuckDuckGo using the registered domain alone, with a globe for missing favicons and local hosts. A file link is a chip with a file icon and line number ([file-link.tsx](apps/desktop/src/components/chat/reply/file-link.tsx)). Clicking it shows the file in its folder. Inline code that names a file, such as `DESIGN.md` or the end of a path, becomes a chip when exactly one file in the chat's folders fits.
- **Appearing:** everything else an agent shows, such as tool rows, plans, cards, code, tables, formulas and checkpoints, fades in once as one piece, 6px up over 240ms without blur (`animate-appear`, [piece-in.tsx](apps/desktop/src/components/chat/piece-in.tsx)). Wrap the whole row, not its parts. A label that changes later just changes.
- **Math** keeps KaTeX's own typeface, in the text's color. A formula comes in as one piece, a wide one scrolls sideways, and one that can't be read shows its LaTeX as inline code.
- What was there when a chat opened doesn't animate ([arrival-context.tsx](apps/desktop/src/contexts/chat/arrival-context.tsx)). Reduced motion shows everything at once.
- **Requests** ([tray](apps/desktop/src/components/chat/tray)): permissions, questions and queued follow-ups rise above the composer, where they are always in view. By default a follow-up steers: it shows here only until the agent has stopped. With Queue chosen in Settings → General it waits its turn, and **Steer** stops the agent and sends it now; one for another model shows which. `⌘↵` (Ctrl+Enter) sends with the other behavior for one message. Clicking a waiting message, or its pencil, edits it in place: Enter saves, Escape cancels, and it waits while it's edited. A permission shows the exact command or diff.
- **Failure:** the reason in plain text with **Try again**, and a way to Settings when it's about the CLI.
- **Stopped:** a **Resume work** pill with a play icon sits above the composer. It sends a continuation using the selected model, reasoning effort, and access settings, and keeps the unsent draft in place.
- **Code and tables** have one hairline frame. Diffs use `success` and `destructive` tints with `+` and `−` signs.
- **Sidebar:** the work in a chat shows left of its title, and its pull request and unread dot on the right (see [Sidebar](#sidebar)).

## Project dialog

[project-dialog.tsx](apps/desktop/src/components/projects/project-dialog.tsx) creates and edits projects, at most 544px wide. The project itself is the center: a 72px tile with its icon on a tint of its own color, and its name in a borderless 24px field under it. The rest stays quiet.

- **Choosing a folder is enough.** The name comes from the folder and the icon from its favicon, both as real values to change. Without a favicon, the folder's name picks a color.
- **Workspace** switches between folders on this computer, a new folder and a Git repository. Its panel opens and closes over `250ms ease-panel`. A repository link pasted as the name switches to it.
- **Icon picker** ([icon-picker.tsx](apps/desktop/src/components/projects/icon-picker.tsx)): search, nine colors, then the images found in the project, symbols and brands in nine columns. Every choice shows on the tile at once, and the picker stays open. Arrow keys move between icons.
- **Cloning** shows git's own progress in the footer, with Cancel. Escape doesn't close the dialog meanwhile.

## Project description

The first section of a project's page ([components/projects/description](apps/desktop/src/components/projects/description)) is a sheet of paper: a `rounded-2xl` card with the file's name in mono along the top.

- **Empty:** the same sheet, blank: the file it will write and "Not written yet" along the top with the model, a few faint static lines of an empty page, then Generate and Write it. Files the project already has are offered in a quiet footer, "Or use a file". No explanations.
- **Being written:** the last five things the agent did, then the text as it arrives, in the same sheet. It follows the text until the person scrolls up.
- **Written:** the Markdown of chats, folded at 340px with a fade and "Read all of it". Updating it shows the new version with Discard and Replace.
- **Editor:** a dialog of up to 960×896px with a toolbar, a 736px page and a footer with the file's path and Save (`⌘S`). Page and Markdown switch between the two views. Its text is styled in [markdown-editor.css](apps/desktop/src/components/projects/description/markdown-editor.css), because MDXEditor's own styles aren't in a layer. The controls of tables and code blocks show on hover and focus. Closing with changes asks first.

## Sidebar

The project sidebar ([app-sidebar.tsx](apps/desktop/src/components/app-sidebar.tsx), parts in [components/sidebar](apps/desktop/src/components/sidebar)) is the shadcn `Sidebar` (`variant="sidebar"`, `collapsible="offcanvas"`), styled from the consumer.

- **Placement:** full height, edge to edge, from behind the traffic lights to the bottom of the window. `--sidebar-width` is 240px by default, set on `SidebarProvider` in `src/routes/__root.tsx`. A 40px empty drag strip (`data-tauri-drag-region`) tops it, under the traffic lights and the topbar nav cluster.
- **Resizing:** dragging the edge ([resize-handle.tsx](apps/desktop/src/components/sidebar/resize-handle.tsx)) sets the width between 208px, which clears the topbar nav cluster, and 360px, which leaves the workspace 440px at 800×600. The limits are in [sidebar-width.ts](apps/desktop/src/lib/sidebar-width.ts). The panes follow the pointer without easing. Double-click goes back to 240px, and with focus the arrow keys, Home and End resize it too. The width is kept across launches.
- **Surface:** the sidebar has no surface of its own (`sidebar-inner` is `bg-transparent`, the container's own `border-r` is off). The body paints `bg-sidebar`: in Tauri that token is a faint tint over the window's native `sidebar` vibrancy, in a browser it's an opaque grey so `dev:web` stays readable. The opaque `bg-background` workspace (`SidebarInset`, `z-20`) sits beside it and draws the divider as its own `border-l border-sidebar-border`.
- **Order:** primary navigation with no header (Home, Projects, Docs, Pull requests), then the **Projects** and **Chats** sections, then a row of icon buttons pinned to the bottom (no divider above the footer): **Settings** (opens the Settings dialog) and **Usage** (opens the Usage dialog) on the left, and **Updates** on the right, which shows a dot when an agent CLI has a newer version and opens Settings → Providers.
- **Rows:** 32px (`h-8`) `SidebarMenuButton`s, `rounded-lg`, `text-sm`, 16px Lucide icons. Primary nav icons are painted with semantic `nav-*` tokens (`nav-new-chat` amber on Home, `nav-projects` blue, `nav-docs` emerald, `nav-prs` violet) at 85% opacity, rising to 100% on hover/active; secondary rows keep monochrome icons (`sidebar-foreground` at 60%, or 55% for quiet action rows like "New project"). Hover shows a softer frosted pill (`bg-sidebar-accent/60`); the active row gets the full `bg-sidebar-accent` pill, `font-medium` and `aria-current="page"`.
- **Legibility:** quiet text (section headers, "New project", "No chats yet") is `sidebar-foreground` at 70% and chat timestamps at 65%. Contrast over real vibrancy is untuned; see Open questions.
- **Sections:** each is a `Collapsible` rendered as a `SidebarGroup`, open until someone closes it. The header is the trigger: muted `text-sm`, brightening on hover. Its chevron is always there, and turns 90° when open. The panel animates its height and opacity, and the chevron its `rotate`, over `250ms ease-panel`; `motion-reduce` makes both instant.
- **Chats:** one with a folder goes under its project, the rest under Chats, the latest first. "Draft" replaces the time of a chat with unsent text, except in the open one. A message for when chats can't be saved shows above Settings. Pinned ones go first, with a small pin beside the time.
- **Show more:** a project shows its first 3 chats and Chats its first 10 ([chat-rows.tsx](apps/desktop/src/components/sidebar/chat-rows.tsx)). A quiet "Show more" row under them shows 10 more on each click, until the project or section is closed, which brings back the first ones. The row shows what the hidden chats need, like a closed project does: a status icon and the unread dot.
- **Chat actions:** hover or focus shows pin and archive beside the time, and the title gives them room. A draft shows delete instead. After half a second, a card on the right shows the whole title, the project and its folder. A right-click opens every action: pin, rename (in the row itself), copy, archive, archive all below, and delete, which asks first. The menu only lists what works. "Archive all below" skips drafts and chats whose agent is working.
- **Filter:** the Projects and Chats headers each end in a filter menu ([chat-filter.tsx](apps/desktop/src/components/sidebar/chat-filter.tsx)) that switches the section between Active and Archived. While it shows the archive, the header says so and the button stays filled. Archived rows offer Restore and Delete instead of pin and archive. Every launch starts on Active.
- **Right-click:** the webview's own menu is off, except in text fields, on links in the workspace and on selected text ([use-block-page-menu.ts](apps/desktop/src/hooks/use-block-page-menu.ts)). Give anything else its own `ContextMenu`.
- **Projects:** each row starts with the project's icon in its color. Hover shows a menu button and New chat, and a right-click opens the same menu. The section header ends in a plus that opens the [project dialog](#project-dialog).
- **Row motion:** a new row opens its own space and fades in, one that leaves closes it, and a reorder slides, over `250ms ease-panel` ([sidebar-row.tsx](apps/desktop/src/components/sidebar/sidebar-row.tsx)). Empty states trade places with the first row the same way. Rows that are there at launch don't animate, and reduced motion makes it instant. Put the space between rows inside them, not in the list's `gap`, or they jump.
- **Overflow:** `SidebarContent` scrolls without a scrollbar and uses `scroll-fade` (see [Scrolling](#scrolling)).
- **Projects** (FR-PR-1, Berd-style): a project row (`Box` icon and name) with its recent chats nested below. When there are no projects, a quiet "New project" row takes their place.
- **Chats:** standalone chats. When there are none, a quiet "No chats yet" line takes their place.
- **Chat status** goes left of the title, in the icon column ([chat-activity.tsx](apps/desktop/src/components/sidebar/chat-activity.tsx)): a turning dotted ring in `working` while its agent works, a question mark on `question` when it waits for an answer, a check on `success` when it finished, and a cross on `destructive` when it failed or was stopped. Only the ring keeps moving. From one state to the next, the disc fills the ring or changes color over `250ms ease-panel`. The sign starts drawing after `100ms` and finishes within `430ms`. The result or time on the right crossfades in place over `250ms`. What is there at launch doesn't animate, and reduced motion stops the ring and makes changes instant.
- **Chat results** go on the right ([chat-status.tsx](apps/desktop/src/components/sidebar/chat-status.tsx)): the pull request (open `success`, merged `nav-prs`, draft gray, closed `destructive`, each with its own icon) and a `usage` dot for a reply nobody has seen. Without either, the relative time (`12h`, `3d`) in muted `font-mono text-xs tabular-nums`. The hover card always has the time and the pull request's title.
- **Nesting:** a project's name is `font-medium`, and its chats are indented under it along a hairline that comes down from its icon. A chevron at the end of the row hides them. A closed project shows what its chats need: a status icon and the unread dot. What is closed is remembered.
- **Navigation:** every row is a router link, so the active pill and the topbar's back (`⌘[`) and forward (`⌘]`) stay in step.

## Usage dialog

[Usage](apps/desktop/src/components/usage/usage-dialog.tsx) opens from the sidebar footer with the same surface, size and rounding as Settings. The header holds the provider filter, a period Select (Past 24h, 7, 30 or 90 days, in local time), the metric toggle and refresh, and the body has an inner `scroll-fade` scroller. Changing the period keeps the last results on screen and fades them to 40% only if the next ones take over 150ms; the skeleton shows only on the first load. When the results change, figures, headings and labels morph with torph's `TextMorph` (`torph/react`, its default timing), and the type bar's segments resize. Changing figures sit where their growth can't push a label: a count goes last on its line, a provider's sessions and share hold opposite edges, and the type legend is a fixed three-column grid. A new period fades in its chart without bar motion; on the same period, a new metric or filter resizes the bars in place. Provider rows slide to their new rank. Reduced motion skips all of it. Cost and Tokens show a headline total and ranked providers beside a stacked time chart, then totals, a share bar and model or time breakdown. Limits hides the period and gives each signed-in provider with limits a card: its plan as a badge, then one row per window ([usage-limit-row.tsx](apps/desktop/src/components/usage/usage-limit-row.tsx)) with the used percentage in `text-2xl`, a bar in `usage`, `warning` from 75% or `destructive` from 90% (the composer ring's levels), a tick at how much of the window has passed, and the reset time beside the pace: ahead (`warning`, more than 5 points over the tick), on, or under. Providers whose CLI reports no limits share one line under the cards instead of an empty card.

## Settings

[SettingsDialog](apps/desktop/src/components/settings/settings-dialog.tsx) opens over the current page (`⌘,` or the sidebar row), at most 960×672, with a 32px margin at the minimum window size. A 208px nav with a search box sits on the left, the section scrolls on the right.

- **Nav:** app-wide sections first with no header, then the **Agents** group. Rows match the project sidebar (32px, `rounded-lg`, `sidebar-accent` pill). Search matches titles and hidden keywords, so "openai" finds Providers.
- **General:** what a message does while an agent works, Steer (the default) or Queue, as a shadcn `RadioGroup` with a line of detail per option, and a line under it naming the `⌘↵` shortcut for the other one.
- **Models:** three parts. **New chat default** is a bordered panel with two rows. Model has the composer's model picker, which also sets the reasoning; with no default it shows what a new chat would start with now, and choosing makes that the default, until **Use last model**. Permissions is a segmented `ToggleGroup` (muted track, the chosen level lighter) with Ask first, Allow edits and Full access, which turns `warning` when chosen. It's the same remembered level the composer's access picker sets. **Starred** lists starred models with their provider, the same list the model picker shows behind its star. They're saved whole (`favoriteModels` in preferences), so Settings keeps listing them, marked unavailable, while their provider loads or is signed out. The model picker only lists the ones it can start now. **Available models** has a search box and one collapsible group per provider, closed until opened, and a search opens the groups that match. A provider that isn't ready shows its state and **Set up**, which opens Providers. Rows reveal **Make default** and the star on hover or focus, and the default carries a `Default` badge.
- **Archived chats:** every archived chat, the last one archived first, with Restore and Delete.
- **Sections:** a `text-xl` title, one or two sentences, then the section's content. Sections that don't exist yet show a dashed "Nothing to set here yet." box.
- **Accounts and Providers** share one layout, built from [components/settings/connection](apps/desktop/src/components/settings/connection): a row of tiles (shadcn `Tabs`), then one open panel for the selected tile, with no card around it. Five tiles wrap to two rows at the minimum window size.
- **Tiles:** a 32px brand mark, the name, and the connection in a word or two. A mark is gray until it's connected, then takes its own colors; the words always say the same.
- **Connecting** is two numbered steps, install then sign in. A step holds its command, its button, and whatever the command needs or prints.
- **Connected** panels are rows with a 40px circle (avatar or icon), a title, a line of detail and at most one button. Accounts adds a `⋯` menu, an "Add another account" row, and asks once in the row itself before signing out. Providers has a row each for the account, the connection test and the version.
- **One-time codes** show one cell per character. One button copies the code and opens the page.
- **Connection states:** Connected (or the number of accounts), Signed out, Not installed, Not confirmed, busy (Signing in, Installing, Updating) and failed. Labels stay short enough for a tile. `destructive` is for failures only.
- **Footer:** the CLI's version or path in monospace, Docs, and Check again.

## Window chrome

- macOS uses the overlay titlebar (`titleBarStyle: "Overlay"`, `hiddenTitle`, `trafficLightPosition { x: 16, y: 24 }` in `tauri.conf.json`). The traffic lights sit centered on the 40px (`h-10`) top row.
- **Vibrancy (macOS only):** `tauri.macos.conf.json` makes the window `transparent` with `windowEffects: ["sidebar"]` (`followsWindowActiveState`, so it goes flat when the window is inactive), which needs `app.macOSPrivateApi` and tauri's `macos-private-api` feature. Other platforms keep an opaque window. Everything outside the opaque workspace shows the native material. `main.tsx` sets `data-tauri` on `<html>` only for the macOS app, so the tint does not apply where there is no vibrancy. [theme-provider.tsx](apps/desktop/src/components/theme-provider.tsx) calls `getCurrentWindow().setTheme()` (`null` for `system`, and waits for that reset before reading the system theme) so the material switches with the app theme.
- [topbar-nav.tsx](apps/desktop/src/components/topbar-nav.tsx): the left cluster (logo mark, sidebar toggle `⌘B`, back `⌘[` and forward `⌘]`). It is `fixed` at `z-30` above both panes, so it holds still while the sidebar collapses. It uses a `pl-20` gap only on macOS desktop (Tauri) to clear the traffic lights; on web (and non-macOS) it uses `pl-4` so the logo aligns with the sidebar icons below it.
- [app-topbar.tsx](apps/desktop/src/components/app-topbar.tsx): the workspace header, with no bottom border, and the right cluster (New chat `⌘N`, disabled search placeholder, GitHub avatar dropdown from `gh`). The header, the nav cluster and the sidebar's top strip are drag regions: empty space drags the window and double-click zooms it, while buttons and popups stay interactive.
- [github-avatar.tsx](apps/desktop/src/components/github-avatar.tsx) (parts in [components/account-menu](apps/desktop/src/components/account-menu)): opens a shadcn `DropdownMenu` with a static profile header, `View account` (opens the GitHub profile), multi-account switcher (`gh auth switch`), and a keyboard-navigable `Theme` radio group (`Light`, `Dark`, `System`). It only switches accounts: adding and removing them lives in Settings → Accounts, which it links to when there is no account.
- Topbar icons are `ghost` `icon-sm` buttons in `muted-foreground`, `foreground` on hover, with a tooltip naming the action and its shortcut.
- The logo mark is a placeholder (prompt chevron and cursor block in `currentColor`). The cat stays out of the topbar.
- There is no single topbar strip: the sidebar's top strip and the workspace header share the 40px row, split by the same divider as the panes below.

Custom components the spec calls for (to be built on shadcn primitives): the cat mascot, agent status badge, tool-call card, permission prompt, task board card, diff hunk with accept/reject, and the ⌘K palette (shadcn `command`).

## States

Every interactive component has default, hover, focus, active, disabled, loading, error and success states. The Button already shows the pattern: `focus-visible:ring-3 ring-ring/50`, `aria-invalid` turns it destructive, and `disabled` sets `opacity-50` and turns off pointer events. Standalone inputs use a focus ring; textareas and input groups use the caret.

Product-specific states:

- **Agent states:** idle, thinking, working, waiting for approval, success, error, stopped. Each has a label and icon, plus the matching mascot state when the mascot is on.
- **Permission requests:** high-salience but calm. The prompt shows exactly what the agent wants to do, with approve and deny actions reachable by keyboard.
- **Empty states:** show the mascot (idle or sleeping), one sentence and a single next action.
- **Loading:** stream content as it arrives. Use skeletons only where nothing can stream yet, and use the loading-screen mascot at app start.
- **Errors:** say what failed and what to do next, in plain words, for example a CLI that isn't installed or isn't signed in (FR-AG-3).

## Motion

- Motion is functional and quiet. `tw-animate-css` provides the enter, exit and spinner utilities.
- Streaming text and status changes animate subtly. Nothing loops except an active working state.
- Theme switching turns transitions off for the moment of the swap (`disableTransitionOnChange` in the theme provider).
- Panel motion uses one curve, `ease-panel` (`cubic-bezier(0.32, 0.72, 0, 1)`, defined in `@theme inline`), which is fast out and long settle like macOS split views.
- Sidebar collapse (`⌘B`): over `300ms ease-panel`, the sidebar gap's `width` shrinks, the workspace grows, and the sidebar keeps its width, slides out and fades. Its content never reflows. The workspace sits above the sidebar, so any sub-pixel drift hides under its opaque edge, and what's left of its edge is always the same vibrancy. The divider is the workspace's `border-l`, so it tracks the edge exactly and fades to transparent as the sidebar collapses.
- Respect `prefers-reduced-motion`: the mascot holds a still frame and transitions become instant.
- Animate the real elements, not snapshots of them, so they stay usable and can change course midway. Chat motion uses `cubic-bezier(0.22, 1, 0.36, 1)`.

## Accessibility

- Visible focus on every interactive element. Buttons, standalone inputs, and other controls use the `ring` token. Textareas and input groups use the caret instead of a focus ring.
- Full keyboard operation: shortcuts for every main action and the ⌘K palette. Single-key shortcuts, like `d` for dark mode today, never fire inside inputs or editors.
- Status is never color-only (see Colors).
- Light and dark themes both meet WCAG AA contrast for text. Theme follows the system by default; the user's choice is stored under the `theme` key in `localStorage`.

## Open questions

- **Warm palette:** the spec asks for a warm neutral palette, but the current tokens are the pure grey shadcn defaults (chroma 0). The warm hue and the primary accent color still need choosing.
- **Monospace font:** which one to load (for example Geist Mono, to match Geist).
- **Mascot:** the art, the sprite size and grid, the palette, and how many animation frames each state gets.
- **Sidebar color:** `sidebar-primary` in dark mode is a blue left over from the template; does it stay? The vibrancy tints (`[data-tauri]` `--sidebar`) are first guesses and need tuning against real wallpapers.
- **Density:** the default sizes for chat text versus metadata in dense views like the task board.
