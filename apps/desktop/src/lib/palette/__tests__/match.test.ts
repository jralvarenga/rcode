import { describe, expect, test } from "bun:test"

import { markWords, scoreFields, searchWords } from "@/lib/palette/match"

/** Shows what is emphasized between brackets. */
function show(text: string, query: string): string {
  return markWords(text, searchWords(query))
    .map(({ text, isMatch }) => (isMatch ? `[${text}]` : text))
    .join("")
}

test("quotes keep the words of a search together", () => {
  expect(searchWords(' "Tile  Cache" ')).toEqual(["tile  cache"])
  expect(searchWords('"tile cache" fix')).toEqual(["tile cache", "fix"])
  // One that isn't closed yet doesn't count, and one inside a word does.
  expect(searchWords("tile “cache")).toEqual(["tile", "cache"])
  expect(searchWords('name="x y')).toEqual(['name="x', "y"])
  expect(searchWords('" ""')).toEqual([])
  expect(show("the tile cache, a tile", '"tile cache"')).toBe(
    "the [tile cache], a tile"
  )
})

describe("scoreFields", () => {
  const score = (text: string, query: string) =>
    scoreFields([{ text, weight: 1 }], searchWords(query))

  test("puts a whole word over its start, and that over the inside", () => {
    expect(score("the page", "page")).toBeGreaterThan(score("pages", "page"))
    expect(score("pages", "page")).toBeGreaterThan(score("homepage", "page"))
  })

  test("needs every word, in any field", () => {
    const fields = [
      { text: "Fix the sidebar", weight: 3 },
      { text: "rcode", weight: 1 },
      { text: undefined, weight: 1 },
    ]
    expect(scoreFields(fields, ["sidebar", "rcode"])).toBeGreaterThan(0)
    expect(scoreFields(fields, ["sidebar", "other"])).toBe(0)
  })

  test("finds a word at its best place in the text", () => {
    expect(score("homepage page", "page")).toBe(score("page", "page"))
  })
})

describe("markWords", () => {
  test("ignores accents and capitals but shows the text as it is", () => {
    expect(show("La Habitación azul", "habitacion")).toBe(
      "La [Habitación] azul"
    )
  })

  test("stays in place after letters that fold to more or fewer", () => {
    expect(show("İ 🐈 e\u0301te\u0301 cat", "cat")).toBe(
      "İ 🐈 e\u0301te\u0301 [cat]"
    )
    expect(show("caf\u0065\u0301 now", "cafe")).toBe("[cafe\u0301] now")
  })

  test("joins words that touch and leaves the rest alone", () => {
    expect(show("sidebar", "side bar")).toBe("[sidebar]")
    expect(show("nothing", "")).toBe("nothing")
    expect(show("", "x")).toBe("")
  })
})
