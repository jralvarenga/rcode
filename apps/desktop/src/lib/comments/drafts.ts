import { create } from "zustand"

import {
  createAttachment,
  discardAttachment,
  isSameFile,
  maxAttachmentBytes,
  maxAttachments,
} from "@/lib/chat/attachments"
import { showError } from "@/lib/errors"
import type { ChatAttachment } from "@/models/chat"
import type { Attaches } from "@/models/comment"

/** What a comment is written on: an issue or a pull request. */
export type CommentTarget = {
  url: string
  /** What its site calls it: `issue`, `merge request`. */
  term: string
  /** The site's name: `GitHub`. */
  site: string
  attaches: Attaches
  /** Whether the site takes files, but only from who can write there. */
  needsWrite?: boolean
}

export type CommentDraft = { text: string; files: ChatAttachment[] }

/** Where Rust looks for the copies of a comment's files (`comment_files.rs`). */
const FOLDER = "comments"

const picture = /\.(?:png|jpe?g|gif|webp)$/i
/** Only GitHub takes them. */
const drawing = /\.svg$/i
const video = /\.(?:mp4|mov|webm)$/i
const maxPictureBytes = 10 * 1024 * 1024

const empty: CommentDraft = { text: "", files: [] }

// Kept while the app runs, so changing tabs or pages doesn't lose a comment.
const useDrafts = create<Record<string, CommentDraft>>(() => ({}))

export function useCommentDraft(url: string): CommentDraft {
  return useDrafts((drafts) => drafts[url] ?? empty)
}

export function readDraft(url: string): CommentDraft {
  return useDrafts.getState()[url] ?? empty
}

export function writeComment(url: string, text: string): void {
  useDrafts.setState({ [url]: { ...readDraft(url), text } })
}

/** Why a file can't go with a comment, or `undefined` when it can. */
export function refuseFile(
  { name, size }: Pick<File, "name" | "size">,
  { attaches, site, needsWrite }: Omit<CommentTarget, "url" | "term">
): string | undefined {
  if (attaches === "nothing") {
    return needsWrite
      ? `${site} only takes files from people who can write to the repository.`
      : `rcode can’t attach files on ${site}.`
  }
  if (!size) return `${name} is empty.`
  if (size > maxAttachmentBytes) return "Files must be 20 MB or smaller."
  if (attaches === "anything") return undefined
  const isVideo = video.test(name)
  if (attaches === "images" && !picture.test(name)) {
    return `${site} only takes PNG, JPEG, GIF and WebP images here.`
  }
  const isDrawing = site === "GitHub" && drawing.test(name)
  if (!isVideo && !isDrawing && !picture.test(name)) {
    return `${site} only takes images and videos here.`
  }
  if (attaches === "media" && size > maxPictureBytes && !isVideo) {
    return `${site} takes images up to 10 MB.`
  }
  return undefined
}

/** Adds files to a comment, and says why others were left out. */
export function addCommentFiles(
  target: CommentTarget,
  added: readonly File[],
  hasFolder = false
): void {
  const draft = readDraft(target.url)
  const files = [...draft.files]
  const problems = new Set<string>()
  if (hasFolder) problems.add("Attach individual files, not folders.")
  for (const file of added) {
    if (files.some((known) => isSameFile(known.file, file))) continue
    const problem =
      refuseFile(file, target) ??
      (files.length >= maxAttachments
        ? `You can attach up to ${maxAttachments} files per comment.`
        : undefined)
    if (problem) problems.add(problem)
    else files.push(createAttachment(FOLDER, file))
  }
  if (files.length > draft.files.length) {
    useDrafts.setState({ [target.url]: { ...draft, files } })
  }
  if (problems.size) showError([...problems].join(" "))
}

export function removeCommentFile(url: string, id: string): void {
  const draft = readDraft(url)
  const removed = draft.files.find((file) => file.id === id)
  if (!removed) return
  const files = draft.files.filter((file) => file !== removed)
  useDrafts.setState({ [url]: { ...draft, files } })
  discardAttachment(removed)
}

/** Empties a comment that was sent, but not what was written since. */
export function clearSentComment(url: string, sent: CommentDraft): void {
  if (readDraft(url).text.trim() === sent.text.trim()) writeComment(url, "")
  for (const { id } of sent.files) removeCommentFile(url, id)
}
