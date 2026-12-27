import type {
  HtmlPart,
  PlanDocumentPart,
  ReplyPart,
  TextPart,
} from "@/models/chat"

/** Whether a part of a reply is something the agent wrote to be read. */
export function isWriting(
  part: ReplyPart
): part is TextPart | PlanDocumentPart | HtmlPart {
  return (
    part.type === "text" || part.type === "planDocument" || part.type === "html"
  )
}
