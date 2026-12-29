import { describe, expect, test } from "bun:test"

import {
  dropEscapes,
  escapeTags,
  markdownStyle,
  mergeEdit,
  splitFrontmatter,
} from "@/lib/projects/markdown"

describe("splitFrontmatter", () => {
  test("keeps every character of the file", () => {
    const text = "---\ntags: [a]\n---\n\n# App\n\n---\n\nMore\n"
    const { frontmatter, body } = splitFrontmatter(text)
    expect(frontmatter).toBe("---\ntags: [a]\n---\n")
    expect(frontmatter + body).toBe(text)
    expect(splitFrontmatter("# App\n\n---\n").frontmatter).toBe("")
  })
})

describe("mergeEdit", () => {
  const original = `<!-- made by a tool -->
# App

See [_chat.tsx](a.tsx) and [[Notes|n]], ~5 files.

| Part | For |
| --- | --- |
| Web | Shop |
| API | Orders |

<!-- keep -->
* One
* Two
`
  const before = `# App

See [\\_chat.tsx](a.tsx) and \\[\\[Notes|n]], \\~5 files.

| Part | For    |
| ---- | ------ |
| Web  | Shop   |
| API  | Orders |

- One
- Two`

  test("leaves everything alone when nothing changed", () => {
    expect(mergeEdit(original, before, before)).toBe(original)
  })

  test("changes only the lines that were edited", () => {
    const after = before.replace("- Two", "- Two\n- Three")
    expect(mergeEdit(original, before, after)).toBe(`${original}- Three\n`)
  })

  test("keeps a comment next to an edited line", () => {
    const after = before.replace("# App", "# My app")
    expect(mergeEdit(original, before, after)).toBe(
      original.replace("# App", "# My app")
    )
  })

  test("keeps the blank lines the editor leaves out", () => {
    const spaced = "\n<!-- a -->\n\n# App\n\nText\n"
    expect(mergeEdit(spaced, "# App\n\nText", "# My app\n\nText")).toBe(
      spaced.replace("# App", "# My app")
    )
  })

  test("changes only the edited row, even if the table gets wider", () => {
    const after = before
      .replace("| Part | For    |", "| Part | For          |")
      .replace("| ---- | ------ |", "| ---- | ------------ |")
      .replace("| Web  | Shop   |", "| Web  | Shop         |")
      .replace("| API  | Orders |", "| API  | Orders, etc. |")
    expect(mergeEdit(original, before, after)).toBe(
      original.replace("| API | Orders |", "| API  | Orders, etc. |")
    )
  })

  test("removes what was removed, and writes a new file", () => {
    const after = before.replace("- One\n", "")
    expect(mergeEdit(original, before, after)).toBe(
      original.replace("* One\n", "")
    )
    expect(mergeEdit("", "", "# New")).toBe("# New\n")
    expect(mergeEdit("# Old\n", "# Old", "")).toBe("")
  })

  test("gives Obsidian its links back, except in code", () => {
    expect(mergeEdit("", "", "\\[\\[A]]\n\n```\n\\[\\[x]]\n```")).toBe(
      "[[A]]\n\n```\n\\[\\[x]]\n```\n"
    )
  })
})

test("markdownStyle goes on with the marks of the file", () => {
  expect(markdownStyle("* one\n* _two_")).toEqual({
    bullet: "*",
    emphasis: "_",
  })
  expect(markdownStyle("- a *b* snake_case")).toEqual({
    bullet: "-",
    emphasis: "*",
  })
})

test("an edit in a table's cell counts, even if it's a hyphen", () => {
  const table = "| a |\n| --- |\n| foo--bar |\n"
  const edited = "| a |\n| - |\n| foo-bar |\n"
  expect(mergeEdit(table, table, edited)).toBe("| a |\n| --- |\n| foo-bar |\n")
})

test("gives links back to Obsidian, but not in inline code", () => {
  const next = "See \\[\\[Page]] and `\\[\\[code]]`.\n"
  expect(mergeEdit("Old.\n", "Old.\n", next)).toBe(
    "See [[Page]] and `\\[\\[code]]`.\n"
  )
})

test("escapes are dropped from prose and kept in code", () => {
  expect(dropEscapes("snake\\_case \\[x] a \\* b \\\\ `a\\_b`")).toBe(
    "snake_case [x] a * b \\ `a\\_b`"
  )
  expect(dropEscapes("```\na\\_b\n```\na\\_b")).toBe("```\na\\_b\n```\na_b")
})

test("angle brackets that aren't HTML are escaped, but not in code", () => {
  expect(escapeTags("By <me@site.com>, a < b and Array<string>")).toBe(
    "By \\<me@site.com>, a \\< b and Array\\<string>"
  )
  const kept =
    "<details>\n<!-- note -->a<br/> \\<b `Array<T>`</details>\n```\n<T>\n```"
  expect(escapeTags(kept)).toBe(kept)
})

test("a bare address stays bare where Markdown isn't rendered", () => {
  expect(
    dropEscapes("Co-Authored-By: Me \\<[me@site.com](mailto:me@site.com)>")
  ).toBe("Co-Authored-By: Me <me@site.com>")
  expect(dropEscapes("[docs](https://site.com)")).toBe(
    "[docs](https://site.com)"
  )
})

test("a space at the end of a line isn't written as an entity", () => {
  expect(mergeEdit("One\n", "One\n", "One *two*&#x20;\n")).toBe("One *two*\n")
})
