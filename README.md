# rcode

A Bun + Turborepo monorepo with a Tauri desktop app, an Astro landing page and a shared shadcn/ui package.

## Layout

- `apps/desktop`: Tauri 2 + React + Vite desktop app (Rust in `src-tauri`)
- `apps/landing`: Astro landing page, using the same components and theme
- `packages/ui`: shared shadcn/ui components, Tailwind v4 theme and `globals.css`
- `packages/typescript-config`: shared TypeScript configs

Linting and formatting use [Biome](https://biomejs.dev), configured in `biome.json` at the root. It also sorts imports and Tailwind classes (including inside `cn` and `cva`).

## Commands

Run from the repo root:

```bash
bun install
bun dev            # opens the desktop app (tauri dev) and serves the landing page on :4321
bun run build      # builds every workspace
bun run lint          # biome lint in every workspace
bun run check-types
bun run check         # biome lint + format check for the whole repo
bun run format        # apply biome formatting and safe fixes
```

Build the release desktop app with `bun run --cwd apps/desktop build:app`.

## Desktop releases and updates

The macOS builds are paused in GitHub Actions, and the macOS app is built by hand for now. A release from Actions has no macOS app, and its update feed has no macOS entry, so installed Mac copies don’t get updates from it.

Release builds check GitHub for stable releases at startup and hourly while rcode is open (NFR-5). The sidebar’s App updates control shows download progress and lets you restart once the update is ready. Download the first updater-enabled build from GitHub.

- **macOS** needs a Mac with Apple Silicon (M1 or newer) and uses the DMG. Intel Macs aren’t supported. Install it in Applications. A release that Apple hasn’t notarized is blocked at its first launch: open System Settings → Privacy & Security and choose **Open Anyway**.
- **Windows** uses the x64 NSIS setup executable. The installer relaunches rcode after replacing it. Tauri verifies updates with the updater key. Authenticode signing is a separate Windows distribution setup.
- **Linux** uses the x86-64 AppImage. Make it executable and launch it from a folder you can write to. In-app updates are enabled when rcode launches as an AppImage.

Releases need the updater key. The Apple values are optional: with `APPLE_CERTIFICATE` set, the macOS app is signed and notarized, and then the rest of them are needed too. These are GitHub Actions repository variables:

- `TAURI_UPDATER_PUBLIC_KEY` holds the contents of the public key from Tauri’s signer.
- `APPLE_SIGNING_IDENTITY` holds the Developer ID Application signing identity.
- `APPLE_TEAM_ID` holds the Apple Developer team ID.

Generate the updater key with `bun run --cwd apps/desktop tauri signer generate --write-keys ~/.tauri/rcode.key`. Keep the same key pair across releases so installed copies can verify future updates. Add the private key contents and its password as `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` in GitHub Actions secrets.

Add `APPLE_CERTIFICATE` (the base64-encoded Developer ID Application .p12), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, and `APPLE_PASSWORD` (an app-specific password for notarization) as Actions secrets.

Merging a pull request into `prod` releases rcode. The release workflow picks the version, builds and signs the desktop and server packages, and publishes them with `latest.json` as the latest GitHub release, which installed copies update to. The version is the one in `apps/desktop/src-tauri/tauri.conf.json` when it's newer than the last release, and otherwise the last release's next patch, so `bun run version` raises it: it turns the changesets of the merged pull requests into `apps/desktop/CHANGELOG.md` and the next version. The release’s notes are what the changelog has since the last one, followed by GitHub’s list of pull requests. A release stops while a changeset is left. To release, run `bun run version` on a branch, merge that into `main`, then open a pull request from `main` into `prod` and merge it with a merge commit. A hotfix branches from `prod` and is merged back into `main` too. To go back, revert the change in `prod`, which releases a newer version without it.

When GitHub Actions can't do it, `bun run release:mac` builds the DMG on an Apple Silicon Mac from the latest `prod`, shows the same notes from the changelog, asks, and publishes it. It uses your own `gh` account, so only an admin of the repository can. Such a release has no builds for other systems and isn't marked as the latest, so installed copies don't update to it. Add `--dry-run` to only build.

With a Developer ID certificate in your keychain, `release:mac` signs the app and has Apple notarize it, so macOS opens it without the block. This needs a paid Apple Developer Program membership, since a free Personal Team can't make that certificate. Set it up once on the Mac that releases:

1. In Xcode → Settings → Accounts, choose your team, then **Manage Certificates… → + → Developer ID Application**. Only the Account Holder can create one.
2. Make an app-specific password at [account.apple.com](https://account.apple.com), and run `xcrun notarytool store-credentials rcode --apple-id <your Apple ID> --team-id <your team ID>`. It asks for the password and keeps it in your keychain.

With a certificate, `--dry-run` signs and notarizes too.

To verify the full flow on each platform, launch an older updater-enabled build, publish a newer one, and check that App updates downloads it and relaunches into the new version.

## Running rcode as a server

`rcode serve` runs chats, agents, watches and schedules without a window (FR-RM-2). In the app, turn it on in Settings → Remote access. On a computer without a screen, use the `rcode-server-*` package of a release (Linux or Windows), and install and sign in to the agent CLIs there:

```bash
./rcode serve --remote         # keep it running; --remote lets paired devices in
./rcode pair --computer        # a link for Settings → Remote access → Add computer
./rcode connect                # T3 Connect: reach it from the T3 Code apps signed in to your account
./rcode pair --browser         # a link that opens rcode in a browser
./rcode service install        # start it at sign-in instead
./rcode service status         # whether it does, and where its log is
./rcode status
./rcode stop
```

On Linux, installing the service also turns on lingering, so it starts with the computer and goes on after you close an SSH session. When that needs `sudo`, it prints the command.

On a VPS, rcode refuses connections from the internet. Open it over Tailscale, or through SSH from your computer, and then open the `localhost` link that `pair --browser` prints:

```bash
ssh -L 3783:localhost:3783 you@your-server
```

Paired devices connect over plain HTTP, so use Tailscale or a network you trust. T3 Connect goes over HTTPS, through T3 and a Cloudflare tunnel.

## Adding computers over SSH

In Settings → Remote access → Add computer → SSH, enter a host or alias from your SSH config. Verify the host key in your terminal first and use an SSH key or agent. rcode finds or starts a server on that computer, or installs the published release of its own version, and pairs through a forward. Leaving the app ends the forward. The remote server keeps running. SSH computers work from macOS and Linux.

If there is no published build for the host, use an installed rcode on its SSH login shell’s `PATH` and run `rcode serve`. To build the server on the host, install Bun, stable Rust and a C toolchain. On Linux, install the OpenSSL development headers and pkg-config. Run the following commands from the source checkout.

```bash
bun install --frozen-lockfile
bun run --cwd apps/desktop build:engine
bun run --cwd apps/desktop build:web
cargo build --no-default-features --manifest-path apps/desktop/src-tauri/Cargo.toml
export PATH="$PWD/apps/desktop/src-tauri/target/debug:$PATH"
rcode serve
```

Add that directory to the SSH login shell’s `PATH` before pairing. With Load balancing enabled in Remote access, the new chat composer chooses among computers with the same repository and model. Use its computer picker to choose where to run a draft.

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
