import { describe, expect, test } from "bun:test"

import { describePrompt, findDocument } from "@/lib/projects/describe-prompt"
import type { ReplyPart } from "@/models/chat"

function texts(...said: string[]): ReplyPart[] {
  return said.map((text, index) => ({
    type: "text",
    id: `${index}`,
    text,
    startedAt: 0,
  }))
}

describe("findDocument", () => {
  test("leaves out what the agent says around it", () => {
    const parts = texts(
      "I'll read the folders first.",
      "Done.\n<project_description>\n# App\n\nText.\n</project_description>\nBye"
    )
    expect(findDocument(parts, true)).toBe("# App\n\nText.\n")
  })

  test("shows it while it's written, without half a tag", () => {
    expect(findDocument(texts("Reading…"), false)).toBeUndefined()
    expect(findDocument(texts("<project_description>\n"), false)).toBe(
      undefined
    )
    const parts = texts("<project_description>\n# App\n\nText.\n</project_de")
    expect(findDocument(parts, false)).toBe("# App\n\nText.\n")
  })

  test("takes off a fence around all of it, but keeps the ones inside", () => {
    const inside = "# App\n\n```bash\nbun dev\n```"
    const fenced = `<project_description>\n\`\`\`\`markdown\n${inside}\n\`\`\`\`\n</project_description>`
    expect(findDocument(texts(fenced), true)).toBe(`${inside}\n`)
  })

  test("accepts a document without tags only when it's done", () => {
    const parts = texts("Let me look.", "# App\n\nText.")
    expect(findDocument(parts, false)).toBeUndefined()
    expect(findDocument(parts, true)).toBe("# App\n\nText.\n")
    const split = texts("Let me look.", "# App", "## Use\n\nText.")
    expect(findDocument(split, true)).toBe("# App\n\n## Use\n\nText.\n")
    expect(findDocument(texts("I couldn't read it."), true)).toBeUndefined()
  })
})

describe("describePrompt", () => {
  test("names every folder and what is there already", () => {
    const options = { name: "Shop", folders: ["/a/web", "/a/api"] }
    const first = describePrompt({ ...options, current: null })
    expect(first).toContain("- /a/web\n- /a/api")
    expect(first).not.toContain("<current_description>")
    const update = describePrompt({ ...options, current: "# Shop" })
    expect(update).toContain("<current_description>\n# Shop\n")
  })
})
