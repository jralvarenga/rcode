import { RELEASES_API } from "@/lib/links"

const CACHE_KEY = "rcode-releases"

/** The end of the disk image's name, as Tauri writes it for Apple Silicon. */
const DISK_IMAGE = "_aarch64.dmg"

interface ReleaseAsset {
  name: string
  browser_download_url: string
}

/** The parts of GitHub's answer the page uses. */
export interface Release {
  draft: boolean
  prerelease: boolean
  assets: ReleaseAsset[]
}

/** The releases this browser tab already read, if storage is there and has them. */
function readCached(): Release[] | null {
  try {
    return JSON.parse(sessionStorage.getItem(CACHE_KEY) ?? "null")
  } catch {
    return null
  }
}

/**
 * The last releases, the newest first. They're asked for once per browser tab,
 * since GitHub limits requests without an account.
 */
export async function fetchReleases(): Promise<Release[]> {
  const cached = readCached()
  if (cached) {
    return cached
  }
  const response = await fetch(RELEASES_API)
  if (!response.ok) {
    throw new Error(`GitHub answered ${response.status}`)
  }
  const answer: Release[] = await response.json()
  const releases = answer.map(({ draft, prerelease, assets }) => ({
    draft,
    prerelease,
    assets: assets.map(({ name, browser_download_url }) => ({
      name,
      browser_download_url,
    })),
  }))
  try {
    sessionStorage.setItem(CACHE_KEY, JSON.stringify(releases))
  } catch {
    // Without storage, the next page view asks again.
  }
  return releases
}

/**
 * The address of the newest disk image. The macOS app can be released on its
 * own, and then that release isn't the one GitHub calls the latest.
 */
export function findDiskImage(
  releases: readonly Release[]
): string | undefined {
  return releases
    .filter(({ draft, prerelease }) => !(draft || prerelease))
    .flatMap(({ assets }) => assets)
    .find(({ name }) => name.endsWith(DISK_IMAGE))?.browser_download_url
}
