import { describe, expect, test } from "bun:test"

import { describeBrowser, isWeb, randomId, readCode } from "@/lib/host/web"

describe("rcode in a browser", () => {
  test("is only what the server marked", () => {
    expect(isWeb).toBe(false)
  })

  test("reads the code of a pairing link", () => {
    expect(readCode("#token=ABCDEFGHJKLM")).toBe("ABCDEFGHJKLM")
    expect(readCode("")).toBeUndefined()
    expect(readCode("#section")).toBeUndefined()
  })

  test("names browsers that also name others", () => {
    const names = {
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36":
        { label: "Chrome on macOS", deviceType: "desktop" },
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0":
        { label: "Edge on Windows", deviceType: "desktop" },
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1":
        { label: "Safari on iPhone", deviceType: "mobile" },
      "Mozilla/5.0 (Linux; Android 15; Pixel Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36":
        { label: "Chrome on Android", deviceType: "tablet" },
      curl: { label: "Browser", deviceType: "desktop" },
    } as const
    for (const [agent, name] of Object.entries(names)) {
      expect(describeBrowser(agent)).toEqual(name)
    }
  })

  test("makes ids like the browser's own", () => {
    const id = randomId()
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    )
    expect(randomId()).not.toBe(id)
  })
})
