/**
 * Gives the app and its Rust crate the version that changesets just wrote in
 * package.json, or the one in the first argument, as the release workflow does.
 */
const desktop = `${import.meta.dir}/..`
const version: string =
  process.argv[2] ?? (await Bun.file(`${desktop}/package.json`).json()).version

/** Replaces the version in a file, and fails when it isn't where it was. */
async function write(file: string, place: RegExp) {
  const path = `${desktop}/src-tauri/${file}`
  const text = await Bun.file(path).text()
  if (!place.test(text)) throw new Error(`There is no version in ${file}`)
  await Bun.write(path, text.replace(place, `$1"${version}"`))
}

await write("tauri.conf.json", /("version": )"[^"]*"/)
// Rust says its own version to servers, agents and other computers.
await write("Cargo.toml", /^(version = )"[^"]*"/m)
await write("Cargo.lock", /(name = "rcode"\r?\nversion = )"[^"]*"/)
