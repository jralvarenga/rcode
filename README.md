# rcode

A Bun + Turborepo monorepo with a Tauri desktop app and a shared shadcn/ui package.

## Layout

- `apps/desktop`: Tauri 2 + React + Vite desktop app (Rust in `src-tauri`)
- `packages/ui`: shared shadcn/ui components, Tailwind v4 theme and `globals.css`
- `packages/typescript-config`: shared TypeScript configs

Linting and formatting use [Biome](https://biomejs.dev), configured in `biome.json` at the root. It also sorts imports and Tailwind classes (including inside `cn` and `cva`).

## Commands

Run from the repo root:

```bash
bun install
bun dev            # opens the desktop app (tauri dev)
bun run build      # builds every workspace
bun run lint          # biome lint in every workspace
bun run check-types
bun run check         # biome lint + format check for the whole repo
bun run format        # apply biome formatting and safe fixes
```

Build the release desktop app with `bun run --cwd apps/desktop build:app`.

## Adding components

Run from the repo root:

```bash
bunx shadcn@latest add button -c apps/desktop
```

This places the ui components in `packages/ui/src/components`.

## Using components

```tsx
import { Button } from "@repo/ui/components/button"
```
