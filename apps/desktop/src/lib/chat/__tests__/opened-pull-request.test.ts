import { expect, test } from "bun:test"

import { findOpenedPullRequest } from "@/lib/chat/opened-pull-request"
import type { ReplyPart } from "@/models/chat"

function command(subject: string, output: string | null): ReplyPart {
  const tool = {
    id: subject,
    kind: "command" as const,
    subject,
    status: "done" as const,
    output,
    diffs: [],
    parentId: null,
  }
  return { type: "tool", id: subject, tool, startedAt: 0 }
}

test("finds the pull request an agent opened, not one it only read about", () => {
  const link = "https://github.com/me/app/pull/12"
  const read = command("gh pr view 3", "https://github.com/me/app/pull/3")
  expect(findOpenedPullRequest([read])).toBeUndefined()
  expect(findOpenedPullRequest([command("gh pr create", null)])).toBeUndefined()
  const opened = command(
    'git push && gh pr create --title "x"',
    `Creating pull request…\n${link}\n`
  )
  expect(findOpenedPullRequest([opened, read])).toBe(link)
})
