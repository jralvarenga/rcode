/**
 * Stops the app from being bundled without the Graphify worker. Tauri packages
 * whatever `src-tauri/graphify` holds, so a build that replaced
 * `beforeBuildCommand` would only fail once the app is running (FR-DO-2).
 */
import { statSync } from "node:fs"
import { join } from "node:path"

const platform = process.env.TAURI_ENV_PLATFORM ?? process.platform
const name = platform.startsWith("win")
  ? "rcode-graphify.exe"
  : "rcode-graphify"
const worker = join(import.meta.dir, "../src-tauri/graphify", name)

if (!statSync(worker, { throwIfNoEntry: false })?.isFile()) {
  console.error(
    [
      `The Graphify worker is missing: ${worker}`,
      "Without it the app can't build context maps.",
      "Install uv (https://docs.astral.sh/uv), then run in apps/desktop:",
      "  bun run build:graphify",
    ].join("\n")
  )
  process.exit(1)
}
