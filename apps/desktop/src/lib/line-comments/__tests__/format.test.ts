import { expect, test } from "bun:test"

import {
  languageOf,
  summarizeLineComments,
  withLineComments,
} from "@/lib/line-comments/format"
import type { LineComment } from "@/models/line-comment"

const comment: LineComment = {
  id: "1",
  place: "changes",
  path: "src/a.ts",
  label: "+2 to +3",
  text: "Why both?",
  quote: "@@ -1,0 +2,2 @@\n+a\n+b",
  language: "diff",
  index: 1,
}

test("a message goes first, then each comment with its lines", () => {
  expect(withLineComments("Look", [comment])).toBe(
    `Look

<line_comment file="src/a.ts" lines="+2 to +3" from="the changes in this checkout">
Why both?

\`\`\`diff
@@ -1,0 +2,2 @@
+a
+b
\`\`\`
</line_comment>`
  )
  expect(withLineComments("Look")).toBe("Look")
})

test("nothing in a comment can end its tag's attributes or its fence", () => {
  const sent = withLineComments("", [
    { ...comment, path: 'a"><b.md', quote: "```\ncode\n```" },
  ])
  expect(sent).toContain('file="a&quot;>&lt;b.md"')
  expect(sent).toContain("````diff\n```\ncode\n```\n````")
})

test("long quotes are cut, and lines that are only quoted say so", () => {
  const quote = Array.from({ length: 250 }, (_, line) => `${line}`).join("\n")
  const sent = withLineComments("", [{ ...comment, text: "", quote }])
  expect(sent).toContain("[I only quoted these lines.]")
  expect(sent).toContain("199\n… 50 more lines")
  expect(sent).not.toContain("\n200\n")
})

test("a summary names each place", () => {
  expect(summarizeLineComments([comment, { ...comment, text: "" }])).toBe(
    "src/a.ts:+2 to +3 Why both?\nsrc/a.ts:+2 to +3"
  )
  expect(languageOf("fix.diff")).toBe("patch")
})
