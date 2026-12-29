/**
 * Puts the page beside the server, which gives it to paired browsers
 * (FR-RM-4). It's the desktop app's own page: `bun run build` makes it first.
 * Text goes along compressed, since a phone may load it over a slow network.
 */
import { cp, mkdir, readdir, rm } from "node:fs/promises"
import { resolve } from "node:path"

const root = resolve(import.meta.dirname, "..")
const from = resolve(root, "dist")
const to = resolve(root, "src-tauri/web")
const TEXT = /\.(?:css|js|json|svg|wasm|ttf)$/

if (!(await Bun.file(resolve(from, "index.html")).exists())) {
  console.error("There is no page yet. Run `bun run build` first.")
  process.exit(1)
}
await mkdir(to, { recursive: true })
for (const name of await readdir(to)) {
  if (name !== "NOTICE") await rm(resolve(to, name), { recursive: true })
}
await cp(from, to, { recursive: true })
for (const name of await readdir(to, { recursive: true })) {
  if (!TEXT.test(name)) continue
  const path = resolve(to, name)
  const bytes = await Bun.file(path).bytes()
  await Bun.write(`${path}.gz`, Bun.gzipSync(bytes, { level: 9 }))
}
