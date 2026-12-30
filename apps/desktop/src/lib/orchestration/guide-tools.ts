import { z } from "zod"

import { readPullRequestUrl, shownLinks } from "@/lib/chat/pull-request-links"
import { callDesktop } from "@/lib/desktop"
import {
  type AgentTool,
  type Caller,
  refuseUnasked,
  tool,
} from "@/lib/orchestration/tool"
import { readGuide, readGuideRun } from "@/lib/review-guides/store"
import { writeGuide } from "@/lib/review-guides/writer"
import { pullRequestDetailSchema } from "@/models/pull-request"

const MOST_AT_ONCE = 10

const url = z
  .string()
  .max(2000)
  .describe(
    "A pull request's link on GitHub, GitLab, Bitbucket Cloud, Origin or Azure DevOps. The chat's own pull request when left out."
  )

/** The pull request a call is about, or the chat's own. */
function pickUrl(given: string | undefined, { chat }: Caller): string {
  const wanted = given ?? shownLinks(chat)[0]
  if (!wanted) {
    throw new Error("This chat has no pull request. Give the link of one.")
  }
  const address = readPullRequestUrl(wanted)
  if (!address) throw new Error(`${wanted} isn't a pull request's link.`)
  return address.url
}

/** The head a pull request is at now, or nothing when its host can't say. */
async function readHead(link: string): Promise<string | null> {
  try {
    const pr = await callDesktop(
      "pull_request_detail",
      { url: link },
      pullRequestDetailSchema
    )
    return pr.headSha
  } catch {
    return null
  }
}

export const guideTools: readonly AgentTool[] = [
  tool({
    name: "write_pull_request_guides",
    description:
      "Starts writing review guides (FR-PR-5): an agent reads each pull request and writes an ordered tour of its change, shown on its Guide tab. Runs take minutes and go on in the background; one already being written is joined. Read the result with read_pull_request_guide.",
    schema: z.object({
      urls: z
        .array(url)
        .max(MOST_AT_ONCE)
        .optional()
        .describe(
          `Up to ${MOST_AT_ONCE} pull requests. The chat's own when left out.`
        ),
    }),
    run: async ({ urls }, caller) => {
      // Each one starts an agent, which only the person may ask for.
      refuseUnasked(caller)
      const links = urls?.length ? urls : [undefined]
      return {
        guides: await Promise.all(
          links.map(async (given) => {
            const link = pickUrl(given, caller)
            return { url: link, run: await writeGuide(link) }
          })
        ),
      }
    },
  }),
  tool({
    name: "read_pull_request_guide",
    description:
      "Reads a pull request's review guide and whether one is being written. `isCurrent` is false once commits were pushed after it was written.",
    isReadOnly: true,
    schema: z.object({ url: url.optional() }),
    run: async (input, caller) => {
      const link = pickUrl(input.url, caller)
      const [guide, head] = await Promise.all([readGuide(link), readHead(link)])
      const run = readGuideRun(link)
      return {
        url: link,
        run: run ?? null,
        guide: guide && {
          headSha: guide.headSha,
          isCurrent: head === null ? null : guide.headSha === head,
          writtenAt: new Date(guide.writtenAt).toISOString(),
          model: guide.model.name,
          stops: guide.stops,
          leftOut: guide.leftOut,
        },
      }
    },
  }),
]
