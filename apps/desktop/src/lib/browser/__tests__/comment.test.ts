import { expect, test } from "bun:test"

import { areaOf, writeComment } from "@/lib/browser/comment"
import type { PointedElement } from "@/lib/browser/scripts"

const button = {
  tag: "button",
  text: "Buy\n  now",
  selector: "#buy",
  components: ["Button", "Card"],
  source: "src/shop.tsx:12",
  rect: { x: 100, y: 50, width: 80, height: 30 },
} as PointedElement

const page = { url: "http://localhost:3000/", title: "Kitten shop" }

test("a comment says what it points at and on which page", () => {
  expect(writeComment(" Make it bigger ", { elements: [button] }, page)).toBe(
    [
      "Make it bigger",
      "",
      "On http://localhost:3000/ (Kitten shop), shown in the attached picture:",
      '- `<button>` "Buy now", selector `#buy`, component `Button in Card`, source `src/shop.tsx:12`',
    ].join("\n")
  )
})

test("a page's text can't close the code it's quoted in", () => {
  const sneaky = { ...button, selector: "a`b", source: "" }
  expect(writeComment("x", { elements: [sneaky] }, page)).toContain("`a'b`")
})

test("the picture has some of what is around, inside the page", () => {
  const size = { width: 170, height: 600 }
  expect(areaOf({ elements: [button] }, size)).toEqual({
    x: 76,
    y: 26,
    width: 94,
    height: 78,
  })
  const region = { x: 10, y: 10, width: 40, height: 40 }
  expect(areaOf({ elements: [], region }, size)).toEqual(region)
  expect(areaOf({ elements: [] }, size)).toBeUndefined()
})
