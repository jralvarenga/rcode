/**
 * Puts the page beside the server, which gives it to paired browsers
 * (FR-RM-4). It's the desktop app's own page: `bun run build` makes it first.
 * The guest page (FR-RM-5) goes in `guest/`, from its own build.
 * Text goes along compressed, since a phone may load it over a slow network.
 */
import { cp, mkdir, readdir, rm } from "node:fs/promises"
import { resolve } from "node:path"

const root = resolve(import.meta.dirname, "..")
const from = resolve(root, "dist")
const to = resolve(root, "src-tauri/web")
const guest = resolve(root, "dist-guest")
const TEXT = /\.(?:css|js|json|svg|wasm|ttf)$/

if (!(await Bun.file(resolve(from, "index.html")).exists())) {
  console.error("There is no page yet. Run `bun run build` first.")
  process.exit(1)
}
if (!(await Bun.file(resolve(guest, "guest.html")).exists())) {
  console.error(
    "There is no guest page yet. Run `vite build --config vite.guest.config.ts` first."
  )
  process.exit(1)
}
await mkdir(to, { recursive: true })
for (const name of await readdir(to)) {
  if (name !== "NOTICE") await rm(resolve(to, name), { recursive: true })
}
await cp(from, to, { recursive: true })
// Its own page, which never shares a file with rcode's.
await cp(resolve(guest, "assets"), resolve(to, "guest/assets"), {
  recursive: true,
})
await cp(resolve(guest, "guest.html"), resolve(to, "guest/index.html"))
for (const name of await readdir(to, { recursive: true })) {
  if (!TEXT.test(name)) continue
  const path = resolve(to, name)
  const bytes = await Bun.file(path).bytes()
  await Bun.write(`${path}.gz`, Bun.gzipSync(bytes, { level: 9 }))
}
