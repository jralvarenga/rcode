import { LATEST_RELEASE_API } from "@/lib/links"

const CACHE_KEY = "rcode-latest-release"

/** The end of the disk image's name, as Tauri writes it for Apple Silicon. */
const DISK_IMAGE = "_aarch64.dmg"

interface ReleaseAsset {
  name: string
  browser_download_url: string
}

/** The parts of GitHub's answer the page uses. */
export interface Release {
  assets: ReleaseAsset[]
}

/** The release this browser tab already read, if storage is there and holds one. */
function readCached(): Release | null {
  try {
    return JSON.parse(sessionStorage.getItem(CACHE_KEY) ?? "null")
  } catch {
    return null
  }
}

/**
 * The latest published release, never a draft or prerelease. It's asked for
 * once per browser tab, since GitHub limits requests without an account.
 */
export async function fetchLatestRelease(): Promise<Release> {
  const cached = readCached()
  if (cached) {
    return cached
  }
  const response = await fetch(LATEST_RELEASE_API)
  if (!response.ok) {
    throw new Error(`GitHub answered ${response.status}`)
  }
  const { assets }: Release = await response.json()
  const release = {
    assets: assets.map(({ name, browser_download_url }) => ({
      name,
      browser_download_url,
    })),
  }
  try {
    sessionStorage.setItem(CACHE_KEY, JSON.stringify(release))
  } catch {
    // Without storage, the next page view asks again.
  }
  return release
}

/** The address of a release's disk image, if it has one. */
export function findDiskImage(release: Release): string | undefined {
  return release.assets.find(({ name }) => name.endsWith(DISK_IMAGE))
    ?.browser_download_url
}
