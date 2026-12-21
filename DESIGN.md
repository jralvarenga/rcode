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

| Token                                | Light                                   | Dark                                                   | Purpose                                    |
| ------------------------------------ | --------------------------------------- | ------------------------------------------------------ | ------------------------------------------ |
| `background` / `foreground`          | `oklch(1 0 0)` / `oklch(0.145 0 0)`     | `oklch(0.145 0 0)` / `oklch(0.985 0 0)`                | App surface and default text               |
| `card` / `card-foreground`           | `oklch(1 0 0)` / `oklch(0.145 0 0)`     | `oklch(0.205 0 0)` / `oklch(0.985 0 0)`                | Raised panels, chat cards, tool-call cards |
| `popover` / `popover-foreground`     | same as card                            | same as card                                           | Menus, palette, tooltips                   |
| `primary` / `primary-foreground`     | `oklch(0.205 0 0)` / `oklch(0.985 0 0)` | `oklch(0.922 0 0)` / `oklch(0.205 0 0)`                | Main actions                               |
| `secondary` / `secondary-foreground` | `oklch(0.97 0 0)` / `oklch(0.205 0 0)`  | `oklch(0.269 0 0)` / `oklch(0.985 0 0)`                | Secondary actions                          |
| `muted` / `muted-foreground`         | `oklch(0.97 0 0)` / `oklch(0.556 0 0)`  | `oklch(0.269 0 0)` / `oklch(0.708 0 0)`                | Quiet surfaces, metadata, timestamps       |
| `accent` / `accent-foreground`       | `oklch(0.97 0 0)` / `oklch(0.205 0 0)`  | `oklch(0.269 0 0)` / `oklch(0.985 0 0)`                | Hover and selected rows                    |
| `destructive`                        | `oklch(0.577 0.245 27.325)`             | `oklch(0.704 0.191 22.216)`                            | Danger: errors, delete, stop agents        |
| `border` / `input`                   | `oklch(0.922 0 0)`                      | `oklch(1 0 0 / 10%)` / `oklch(1 0 0 / 15%)`            | Hairline dividers and input outlines       |
| `ring`                               | `oklch(0.708 0 0)`                      | `oklch(0.556 0 0)`                                     | Focus rings                                |
| `chart-1`…`chart-5`                  | grey ramp `0.87` → `0.269`              | same                                                   | Usage and cost charts                      |
| `sidebar-*`                          | sidebar variants of the above           | `sidebar-primary` is blue `oklch(0.488 0.243 264.376)` | Project sidebar                            |

Rules:

- `destructive` is the danger token. `success` and `warning` don't exist yet (see Open questions); until they do, don't invent one-off colors for them.
- Success uses `primary` unless the design needs a separate color.
- Never use color alone for status: pair it with an icon, a label or the mascot's state, so agent status (running, waiting for approval, failed, done) reads in grayscale.
- Borders stay hairline (`border`); no heavy borders unless a design needs them.
- No gradient-heavy palettes.

## Typography

- **Display and body:** Geist Variable (`--font-sans`, `--font-heading`), loaded from `@fontsource-variable/geist`.
- **Utility (monospace):** used for code, diffs, terminal output, branch names, model ids, token counts and keyboard hints. No mono font is loaded yet, so `font-mono` falls back to the system monospace stack (see Open questions).
- **Size:** base text is 16px. Use smaller sizes only for dense metadata (timestamps, token counts), never for chat content.
- **Weights:** normal, medium and bold only. Never semibold or black.
- Never use all caps with wide letter spacing unless Rigo asks for it.

## Spacing and layout

- Tailwind's default 4px spacing scale. Radius base `--radius: 0.625rem`, with `sm`/`md`/`lg`/`xl`… derived from it in `@theme inline`.
- One master layout for the desktop window: a project sidebar (projects and their recent chats, FR-PR-1) plus a main workspace that holds chat, file tree + editor, diff and terminal panels (FR-PR-3). Page-specific layouts are exceptions to this layout, not new layouts.
- This is a desktop-first product. Design for the default window size first (800×600 minimum, set in `tauri.conf.json`), then larger windows. Panels resize instead of wrapping.
- Use flex first, grid second. No horizontal scrolling except inside code, diff and terminal views.

## Components

Every UI primitive and component comes from **shadcn**, installed with `bunx shadcn@latest add <component> -c apps/desktop` into `packages/ui/src/components` (style `ui-sdk-vega`, base color `neutral`, lucide icons, built on `@ui-sdk/react`). Check shadcn before building anything. Only rcode-specific pieces with no shadcn equivalent are custom, and those are composed from shadcn primitives.

Installed today:

- **Button** ([button.tsx](packages/ui/src/components/button.tsx)): variants `default`, `outline`, `secondary`, `ghost`, `destructive`, `link`; sizes `default`, `xs`, `sm`, `lg`, `icon`, `icon-xs`, `icon-sm`, `icon-lg`.

Custom components the spec calls for (to be built on shadcn primitives): the cat mascot, agent status badge, tool-call card, permission prompt, task board card, diff hunk with accept/reject, and the ⌘K palette (shadcn `command`).

## States

Every interactive component has default, hover, focus, active, disabled, loading, error and success states. The Button already shows the pattern: `focus-visible:ring-3 ring-ring/50`, `aria-invalid` turns it destructive, and `disabled` sets `opacity-50` and turns off pointer events.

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
- Respect `prefers-reduced-motion`: the mascot holds a still frame and transitions become instant.

## Accessibility

- Visible focus on every interactive element (`ring` token).
- Full keyboard operation: shortcuts for every main action and the ⌘K palette. Single-key shortcuts, like `d` for dark mode today, never fire inside inputs or editors.
- Status is never color-only (see Colors).
- Light and dark themes both meet WCAG AA contrast for text. Theme follows the system by default; the user's choice is stored under the `theme` key in `localStorage`.

## Open questions

- **Warm palette:** the spec asks for a warm neutral palette, but the current tokens are the pure grey shadcn defaults (chroma 0). The warm hue and the primary accent color still need choosing.
- **Missing tokens:** `success` and `warning` need defining, for light and dark.
- **Monospace font:** which one to load (for example Geist Mono, to match Geist).
- **Mascot:** the art, the sprite size and grid, the palette, and how many animation frames each state gets.
- **Sidebar color:** `sidebar-primary` in dark mode is a blue left over from the template; does it stay?
- **Density:** the default sizes for chat text versus metadata in dense views like the task board.
