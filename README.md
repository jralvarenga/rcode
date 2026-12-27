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

## Desktop releases and updates

Release builds check GitHub for stable releases at startup and hourly while rcode is open (NFR-5). The sidebar’s App updates control shows download progress and lets you restart once the update is ready. Download the first updater-enabled build from GitHub.

- **macOS** uses the DMG for Apple Silicon or Intel. Install it in Applications.
- **Windows** uses the x64 NSIS setup executable. The installer relaunches rcode after replacing it. Tauri verifies updates with the updater key. Authenticode signing is a separate Windows distribution setup.
- **Linux** uses the x86-64 AppImage. Make it executable and launch it from a folder you can write to. In-app updates are enabled when rcode launches as an AppImage.

Set these GitHub Actions repository variables before cutting the first release.

- `TAURI_UPDATER_PUBLIC_KEY` holds the contents of the public key from Tauri’s signer.
- `APPLE_SIGNING_IDENTITY` holds the Developer ID Application signing identity.
- `APPLE_TEAM_ID` holds the Apple Developer team ID.

Generate the updater key with `bun run --cwd apps/desktop tauri signer generate --write-keys ~/.tauri/rcode.key`. Keep the same key pair across releases so installed copies can verify future updates. Add the private key contents and its password as `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` in GitHub Actions secrets.

Add `APPLE_CERTIFICATE` (the base64-encoded Developer ID Application .p12), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, and `APPLE_PASSWORD` (an app-specific password for notarization) as Actions secrets.

Push a stable tag such as `v0.1.0` to run the release workflow. The tag sets the bundled app version. Once the workflow uploads all four builds and `latest.json`, publish the draft as the latest GitHub release. To verify the full flow on each platform, launch an older updater-enabled build, publish a newer one, and check that App updates downloads it and relaunches into the new version.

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
