/**
 * Releases rcode for this Mac's processor by hand, for when GitHub Actions
 * can't. A merge into `prod` is still the normal way, and the only one that
 * builds every system.
 *
 * Only an admin of the repository can publish: `gh` uses the account of whoever
 * runs this, and GitHub refuses the rest. Nothing here gives anyone access.
 *
 * `--dry-run` builds what is checked out and publishes nothing.
 */
import { stat } from "node:fs/promises"
import { resolve } from "node:path"
import { $ } from "bun"

const REPOSITORY = "jralvarenga/rcode"
const GITHUB = `https://github.com/${REPOSITORY}`
const desktop = resolve(import.meta.dirname, "..")
const root = resolve(desktop, "../..")
const isDryRun = process.argv.includes("--dry-run")

function stop(why: string): never {
  console.error(why)
  process.exit(1)
}

$.cwd(root)
if (process.platform !== "darwin") stop("This only builds the macOS app.")

if (!isDryRun) {
  const access = await $`gh api repos/${REPOSITORY} --jq .permissions.admin`
    .nothrow()
    .quiet()
  if (access.exitCode !== 0) {
    stop("Couldn't check your access. Sign in with `gh auth login` first.")
  }
  if (access.text().trim() !== "true") {
    stop(`Only an admin of ${REPOSITORY} can release rcode.`)
  }
}

await $`git fetch --quiet --tags ${GITHUB} prod`
const head = (await $`git rev-parse HEAD`.text()).trim()
if (!isDryRun) {
  const prod = (await $`git rev-parse FETCH_HEAD`.text()).trim()
  if (head !== prod) {
    stop("Check out the latest prod first: git switch --detach origin/prod")
  }
  if ((await $`git status --porcelain`.text()).trim()) {
    stop("There are uncommitted changes. A release only has what is in prod.")
  }
  const changesets = await $`bash .github/scripts/check-changesets.sh prod`
    .nothrow()
    .quiet()
  if (changesets.exitCode !== 0) {
    stop(changesets.stdout.toString().trim().replace("::error::", ""))
  }
}

const next = await $`bash .github/scripts/next-version.sh`.nothrow().quiet()
if (next.exitCode !== 0) stop(next.stderr.toString().trim())
const version = next.text().trim().replace("version=", "")
const tag = `v${version}`
const notes = await $`bash .github/scripts/release-notes.sh`.text()
console.log(notes.trim() || "The changelog has nothing new.")

if (!isDryRun && !confirm(`Build and publish ${tag} on GitHub?`)) {
  stop("Nothing was released.")
}

// With the updater's public key, this copy updates to the next full release.
const key = await $`gh variable get TAURI_UPDATER_PUBLIC_KEY -R ${REPOSITORY}`
  .nothrow()
  .quiet()
if (key.exitCode !== 0 && !isDryRun) stop("Couldn't read the updater's key.")
const config = JSON.stringify({
  version,
  ...(key.exitCode === 0 && {
    plugins: {
      updater: {
        pubkey: key.text().trim(),
        endpoints: [`${GITHUB}/releases/latest/download/latest.json`],
        requireSignedVersion: true,
      },
    },
  }),
})
await $`bun run build:app --bundles dmg --config ${config}`.cwd(desktop).env({
  ...process.env,
  APPLE_SIGNING_IDENTITY: process.env.APPLE_SIGNING_IDENTITY ?? "-",
})

const processor = process.arch === "arm64" ? "aarch64" : "x64"
const dmg = resolve(
  desktop,
  `src-tauri/target/release/bundle/dmg/rcode_${version}_${processor}.dmg`
)
await stat(dmg).catch(() => stop(`The build left no ${dmg}`))
if (isDryRun) {
  console.log(`Built ${dmg}\nNothing was published.`)
  process.exit(0)
}

// It has no `latest.json`, so as the latest release it would break the update
// check of the copies people have.
await $`gh release create ${tag} ${dmg} -R ${REPOSITORY} --target ${head} --title ${tag} --notes ${notes} --generate-notes --latest=false`
