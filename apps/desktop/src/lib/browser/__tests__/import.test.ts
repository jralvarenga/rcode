import { describe, expect, test } from "bun:test"

import {
  blockedStep,
  blockedText,
  canRetry,
  chosenCookies,
  cookieCount,
  filterSites,
  initialStep,
  keepChosen,
  listSites,
  outcomeStep,
} from "@/lib/browser/import"
import {
  type ImportSource,
  importBlockedSchema,
  importOutcomeSchema,
  importSitesSchema,
} from "@/models/browser-import"

const chrome: ImportSource = {
  id: "chrome",
  name: "Chrome",
  profiles: [{ id: "Default", name: "Person" }],
}

const sites = [
  { site: "github.com", cookies: 12 },
  { site: "google.com", cookies: 30 },
  { site: "example.org", cookies: 1 },
]

describe("the import's steps", () => {
  test("starts where the browser lets it", () => {
    expect(initialStep(chrome)).toEqual({ step: "choose" })
    expect(initialStep({ ...chrome, unavailable: "browserRunning" })).toEqual({
      step: "quit",
    })
    expect(
      initialStep({ ...chrome, unavailable: "needsFullDiskAccess" })
    ).toEqual({ step: "fullDiskAccess", isStillNeeded: false })
    expect(initialStep({ ...chrome, profiles: [] })).toEqual({
      step: "blocked",
      reason: "unknownProfile",
    })
    expect(initialStep({ ...chrome, unavailable: "notInstalled" })).toEqual({
      step: "blocked",
      reason: "notInstalled",
    })
  })

  test("sends a locked database to the quit step", () => {
    expect(blockedStep("databaseLocked", true)).toEqual({ step: "quit" })
    expect(blockedStep("needsFullDiskAccess", true)).toEqual({
      step: "fullDiskAccess",
      isStillNeeded: true,
    })
  })

  test("ends with what was imported, or why not", () => {
    expect(
      outcomeStep({
        kind: "imported",
        imported: 4,
        skipped: 1,
        skippedSites: ["a.com"],
      })
    ).toEqual({
      step: "done",
      imported: 4,
      skipped: 1,
      skippedSites: ["a.com"],
    })
    expect(
      outcomeStep({ kind: "blocked", reason: "needsKeychainApproval" })
    ).toEqual({ step: "blocked", reason: "needsKeychainApproval" })
    expect(outcomeStep({ kind: "blocked", reason: "browserRunning" })).toEqual({
      step: "quit",
    })
  })

  test("only offers to try again when that can work", () => {
    expect(canRetry("needsKeychainApproval")).toBe(true)
    expect(canRetry("browserOff")).toBe(true)
    expect(canRetry("keychainItemMissing")).toBe(false)
    expect(canRetry("unknownFormat")).toBe(false)
  })

  test("says something for every reason", () => {
    for (const reason of importBlockedSchema.options) {
      expect(blockedText(reason, "Chrome").length).toBeGreaterThan(10)
    }
    expect(blockedText("keychainItemMissing", "Brave")).toContain("Brave")
  })
})

describe("choosing sites", () => {
  test("finds sites by their name", () => {
    expect(filterSites(sites, "GOO").map(({ site }) => site)).toEqual([
      "google.com",
    ])
    expect(filterSites(sites, " ")).toHaveLength(3)
  })

  test("counts the chosen cookies and forgets sites that are gone", () => {
    const chosen = new Set(["github.com", "example.org", "gone.dev"])
    expect(chosenCookies(sites, chosen)).toBe(13)
    expect([...keepChosen(sites, chosen)]).toEqual([
      "github.com",
      "example.org",
    ])
  })

  test("names a few sites and counts the rest", () => {
    expect(listSites([])).toBe("")
    expect(listSites(["a.com"])).toBe("a.com")
    expect(listSites(["a.com", "b.com", "c.com"])).toBe(
      "a.com, b.com and c.com"
    )
    expect(listSites(["a", "b", "c", "d", "e"])).toBe("a, b, c and 2 more")
    expect(cookieCount(0)).toBe("no cookies")
    expect(cookieCount(1)).toBe("1 cookie")
  })
})

describe("what Rust sends", () => {
  test("is only names and counts", () => {
    const parsed = importSitesSchema.parse({
      kind: "sites",
      sites,
      total: 43,
    })
    expect(parsed.kind).toBe("sites")
    expect(
      importOutcomeSchema.safeParse({ kind: "blocked", reason: "nope" }).success
    ).toBe(false)
  })
})
