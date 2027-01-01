import { afterEach, beforeEach, describe, expect, it } from "bun:test"

import { fetchReleases, findDiskImage, type Release } from "../releases"

const realFetch = globalThis.fetch
const realStorage = Object.getOwnPropertyDescriptor(
  globalThis,
  "sessionStorage"
)

function buildRelease(names: string[]): Release {
  return {
    draft: false,
    prerelease: false,
    assets: names.map((name) => ({
      name,
      browser_download_url: `https://example.com/${name}`,
    })),
  }
}

function setStorage(storage: Pick<Storage, "getItem" | "setItem">): void {
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: storage,
  })
}

/** Answers every request with this, and counts them. */
function answerWith(body: unknown, status = 200): { count: number } {
  const requests = { count: 0 }
  globalThis.fetch = Object.assign(
    async () => {
      requests.count += 1
      return Response.json(body, { status })
    },
    { preconnect: realFetch.preconnect }
  )
  return requests
}

beforeEach(() => {
  const items = new Map<string, string>()
  setStorage({
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value)
    },
  })
})

afterEach(() => {
  globalThis.fetch = realFetch
  if (realStorage) {
    Object.defineProperty(globalThis, "sessionStorage", realStorage)
  } else {
    Reflect.deleteProperty(globalThis, "sessionStorage")
  }
})

describe("findDiskImage", () => {
  const release = buildRelease([
    "latest.json",
    "rcode-aarch64.app.tar.gz",
    "rcode-windows-x64-setup.exe",
    "rcode_0.1.0_x64.dmg",
    "rcode_0.1.0_aarch64.dmg",
  ])

  it("finds the disk image for Apple Silicon", () => {
    expect(findDiskImage([release])).toBe(
      "https://example.com/rcode_0.1.0_aarch64.dmg"
    )
  })

  it("finds nothing in a release without a disk image", () => {
    const updatesOnly = buildRelease(["rcode-aarch64.app.tar.gz"])
    expect(findDiskImage([updatesOnly])).toBeUndefined()
  })

  it("takes the newest one that is published, past releases without it", () => {
    const beta = {
      ...buildRelease(["rcode_0.4.0_aarch64.dmg"]),
      prerelease: true,
    }
    const windowsOnly = buildRelease(["rcode-windows-x64-setup.exe"])
    const mac = buildRelease(["rcode_0.3.0_aarch64.dmg"])
    expect(findDiskImage([beta, windowsOnly, mac, release])).toBe(
      "https://example.com/rcode_0.3.0_aarch64.dmg"
    )
  })
})

describe("fetchReleases", () => {
  it("asks GitHub once per browser tab", async () => {
    const releases = [buildRelease(["rcode_0.1.0_aarch64.dmg"])]
    const requests = answerWith(releases)
    expect(await fetchReleases()).toEqual(releases)
    expect(await fetchReleases()).toEqual(releases)
    expect(requests.count).toBe(1)
  })

  it("fails when there is no release, and asks again next time", async () => {
    const requests = answerWith({ message: "Not Found" }, 404)
    await expect(fetchReleases()).rejects.toThrow("404")
    await expect(fetchReleases()).rejects.toThrow("404")
    expect(requests.count).toBe(2)
  })

  it("works when storage is blocked", async () => {
    const releases = [buildRelease([])]
    const block = () => {
      throw new Error("Blocked")
    }
    setStorage({ getItem: block, setItem: block })
    answerWith(releases)
    expect(await fetchReleases()).toEqual(releases)
  })
})
