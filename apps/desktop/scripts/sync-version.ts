/** Gives the app the version that changesets just wrote in package.json. */
const desktop = `${import.meta.dir}/..`
const { version } = await Bun.file(`${desktop}/package.json`).json()

const path = `${desktop}/src-tauri/tauri.conf.json`
const config = await Bun.file(path).text()
await Bun.write(
  path,
  config.replace(/"version": "[^"]*"/, `"version": "${version}"`)
)
