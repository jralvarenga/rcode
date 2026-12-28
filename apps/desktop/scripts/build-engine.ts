/**
 * Builds the engine, the page without a window that `rcode serve` runs, into
 * one program with its own runtime. `RCODE_ENGINE_TARGET` builds it for another
 * system, as Bun names them: `bun-linux-x64`.
 */
import { mkdir } from "node:fs/promises"
import { resolve } from "node:path"

const root = resolve(import.meta.dirname, "..")
const target = process.env.RCODE_ENGINE_TARGET
const isWindows = target
  ? target.includes("windows")
  : process.platform === "win32"
const folder = resolve(root, "src-tauri/engine")
const program = resolve(folder, isWindows ? "rcode-engine.exe" : "rcode-engine")

/** Runs a command, and ends with it when it fails. */
async function run(...command: string[]): Promise<void> {
  const child = Bun.spawn(command, {
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
  })
  const code = await child.exited
  if (code !== 0) process.exit(code)
}

await mkdir(folder, { recursive: true })
await run(
  process.execPath,
  "x",
  "vite",
  "build",
  "--config",
  "vite.engine.config.ts",
  "--logLevel",
  "warn"
)
await run(
  process.execPath,
  "build",
  "--compile",
  "--minify-syntax",
  "--minify-whitespace",
  ...(target ? [`--target=${target}`] : []),
  "dist-engine/engine.js",
  "--outfile",
  program
)
