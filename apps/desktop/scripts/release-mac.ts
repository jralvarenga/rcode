/**
 * Releases rcode for Macs with Apple Silicon by hand, which are the only ones it
 * runs on. A merge into `prod` releases it for the other systems.
 *
 * Only an admin of the repository can publish: `gh` uses the account of whoever
 * runs this, and GitHub refuses the rest. Nothing here gives anyone access.
 *
 * With a Developer ID certificate in the keychain, the app is signed with it and
 * notarized by Apple. The sign-in for that is in the keychain too, saved once
 * with `notarytool`. Without a certificate the app is only signed ad hoc, and
 * macOS blocks its first launch until the person allows it.
 *
 * `--dry-run` builds what is checked out and publishes nothing.
 */
import { stat } from "node:fs/promises"
import { resolve } from "node:path"
import { $ } from "bun"

const REPOSITORY = "jralvarenga/rcode"
const GITHUB = `https://github.com/${REPOSITORY}`
const NOTARY_PROFILE = "rcode"
const desktop = resolve(import.meta.dirname, "..")
const root = resolve(desktop, "../..")
const isDryRun = process.argv.includes("--dry-run")

function stop(why: string): never {
  console.error(why)
  process.exit(1)
}

/** The certificate to sign with, or `null` when this Mac has none. */
async function findIdentity(): Promise<string | null> {
  const chosen = process.env.APPLE_SIGNING_IDENTITY
  if (chosen) return chosen === "-" ? null : chosen
  const found = await $`security find-identity -v -p codesigning`.text()
  const matches = found.matchAll(/"(Developer ID Application: [^"]+)"/g)
  const identities = [...new Set(Array.from(matches, ([, name]) => name))]
  if (identities.length > 1) {
    stop(
      `Choose a certificate with APPLE_SIGNING_IDENTITY:\n${identities.join("\n")}`
    )
  }
  return identities[0] ?? null
}

/** Has Apple check the disk image, and attaches its answer to it. */
async function notarize(dmg: string): Promise<void> {
  console.log("Waiting for Apple to notarize it, which can take minutes.")
  const sent =
    await $`xcrun notarytool submit ${dmg} --keychain-profile ${NOTARY_PROFILE} --wait --output-format json`
      .nothrow()
      .quiet()
  if (sent.exitCode !== 0) {
    stop(`Couldn't notarize it: ${sent.stderr}${sent.stdout}`)
  }
  const { id, status } = sent.json()
  // A refusal isn't a failure of the command.
  if (status !== "Accepted") {
    await $`xcrun notarytool log ${id} --keychain-profile ${NOTARY_PROFILE}`.nothrow()
    stop(`Apple didn't notarize it: ${status}`)
  }
  await $`xcrun stapler staple ${dmg}`
  await $`spctl --assess --type open --context context:primary-signature --verbose ${dmg}`
}

$.cwd(root)
if (process.platform !== "darwin" || process.arch !== "arm64") {
  stop("This only builds the macOS app, on a Mac with Apple Silicon.")
}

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

const identity = await findIdentity()
if (identity) {
  const profile =
    await $`xcrun notarytool history --keychain-profile ${NOTARY_PROFILE}`
      .nothrow()
      .quiet()
  if (profile.exitCode !== 0) {
    stop(
      `Couldn't sign in to Apple's notary service. Save the sign-in with: xcrun notarytool store-credentials ${NOTARY_PROFILE}\n${profile.stderr}`
    )
  }
  console.log(`Signing with ${identity}`)
} else {
  console.warn(
    "No Developer ID certificate, so macOS will block the first launch of this build. See the README."
  )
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
  APPLE_SIGNING_IDENTITY: identity ?? "-",
  // Tauri doesn't sign resources, and Apple refuses an app with one unsigned.
  RCODE_ENGINE_SIGNING_IDENTITY: identity ?? "-",
})

const dmg = resolve(
  desktop,
  `src-tauri/target/release/bundle/dmg/rcode_${version}_aarch64.dmg`
)
await stat(dmg).catch(() => stop(`The build left no ${dmg}`))
if (identity) await notarize(dmg)
if (isDryRun) {
  console.log(`Built ${dmg}\nNothing was published.`)
  process.exit(0)
}

// It has no `latest.json`, so as the latest release it would break the update
// check of the copies people have.
await $`gh release create ${tag} ${dmg} -R ${REPOSITORY} --target ${head} --title ${tag} --notes ${notes} --generate-notes --latest=false`
