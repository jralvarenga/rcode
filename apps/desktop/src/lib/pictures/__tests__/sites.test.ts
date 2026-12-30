import { describe, expect, test } from "bun:test"

import {
  newIssuePage,
  pageTakesPictures,
  pictureSite,
} from "@/lib/pictures/sites"

describe("the hosts of pictures", () => {
  test("are told by the page", () => {
    const pages = {
      "https://github.com/me/app/pull/1": "github",
      "https://github.com/me/app/issues/1": "github",
      "https://gitlab.com/a/b/-/merge_requests/1": "gitlab",
      "https://gitlab.com/a/b/-/issues/1": "gitlab",
      "https://linear.app/acme/issue/ENG-1": "linear",
      "https://app.clickup.com/t/86abc1x": "clickup",
      "https://acme.atlassian.net/browse/OPS-1": undefined,
      "https://example.com/": undefined,
    }
    for (const [page, site] of Object.entries(pages)) {
      expect(pictureSite(page)).toBe(site as never)
    }
  })

  test("only take pictures where there is a way to send them", () => {
    expect(pageTakesPictures("https://github.com/me/app/pull/1")).toBe(true)
    expect(pageTakesPictures("https://app.clickup.com/t/86abc1x")).toBe(false)
  })

  test("have a place for a new issue's pictures", () => {
    expect(
      newIssuePage({ tracker: "gitlab", host: "gitlab.com" }, "a/b/c")
    ).toBe("https://gitlab.com/a/b/c")
    expect(
      newIssuePage({ tracker: "linear", host: "linear.app" }, "team-id")
    ).toBe("https://linear.app")
  })
})
