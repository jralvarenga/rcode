import type { IssueComment, IssueReaction, ReactionEmoji } from "@/models/issue"

/** The reactions people can choose, in GitHub's order. */
export const reactionEmojis: readonly {
  id: ReactionEmoji
  character: string
  name: string
}[] = [
  { id: "thumbsUp", character: "👍", name: "Thumbs up" },
  { id: "thumbsDown", character: "👎", name: "Thumbs down" },
  { id: "laugh", character: "😄", name: "Laugh" },
  { id: "hooray", character: "🎉", name: "Hooray" },
  { id: "confused", character: "😕", name: "Confused" },
  { id: "heart", character: "❤️", name: "Heart" },
  { id: "rocket", character: "🚀", name: "Rocket" },
  { id: "eyes", character: "👀", name: "Eyes" },
]

/** The reactions once this account adds one, or takes it back. */
export function withReaction(
  reactions: IssueReaction[],
  emoji: ReactionEmoji,
  add: boolean
): IssueReaction[] {
  return reactionEmojis.flatMap(({ id }) => {
    const found = reactions.find((one) => one.emoji === id)
    if (id !== emoji || (found?.isMine ?? false) === add) return found ?? []
    const count = (found?.count ?? 0) + (add ? 1 : -1)
    return count > 0 ? { emoji, count, isMine: add } : []
  })
}

/** The same on one of the comments. */
export function withCommentReaction(
  comments: IssueComment[],
  comment: string,
  emoji: ReactionEmoji,
  add: boolean
): IssueComment[] {
  return comments.map((one) =>
    one.id === comment
      ? { ...one, reactions: withReaction(one.reactions, emoji, add) }
      : one
  )
}
