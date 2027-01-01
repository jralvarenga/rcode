import { z } from "zod"

import { copyAttachment } from "@/lib/chat/attachments"
import { callDesktop } from "@/lib/desktop"
import { showError } from "@/lib/errors"
import type { ChatAttachment } from "@/models/chat"

/** Sends a comment with files, from copies of them that rcode keeps. */
export async function sendCommentWithFiles(
  command: "comment_with_files" | "pull_request_comment",
  url: string,
  body: string,
  attachments: readonly ChatAttachment[]
): Promise<void> {
  const files = await Promise.all(
    attachments.map(async (attachment) => ({
      saved: await copyAttachment(attachment),
      name: attachment.name,
      type: attachment.type,
    }))
  )
  // What the site left out of a comment that was sent all the same.
  const missing = await callDesktop(
    command,
    { url, body, files },
    z.string().nullable()
  )
  if (missing) showError(missing)
}
