import type { ChatTurn, PlanDocumentPart } from "@/models/chat"

/** A plan an agent wrote in a chat. */
export type WrittenPlan = {
  /** The reply and the part, since CLIs number parts in each reply. */
  id: string
  title: string
  text: string
  isWriting: boolean
}

export function planId(turnId: string, partId: string): string {
  return `${turnId}:${partId}`
}

/** Every plan of a chat, the latest first. */
export function listPlans(turns: readonly ChatTurn[]): WrittenPlan[] {
  return turns
    .flatMap((turn) =>
      turn.parts.flatMap((part) =>
        part.type === "planDocument" && part.text.trim()
          ? [toPlan(turn, part)]
          : []
      )
    )
    .reverse()
}

export function toPlan(turn: ChatTurn, part: PlanDocumentPart): WrittenPlan {
  return {
    id: planId(turn.id, part.id),
    title: planTitle(part.text),
    text: part.text,
    isWriting: turn.status === "running" && !part.endedAt,
  }
}

/** Its first heading, or its first line without the Markdown. */
export function planTitle(text: string): string {
  const lines = text.split("\n").map((line) => line.trim())
  const line =
    lines.find((line) => /^#{1,6} \S/.test(line)) ?? lines.find(Boolean) ?? ""
  const plain = line
    .replace(/^(#{1,6}|[-*+]|\d+[.)])\s+/, "")
    .replace(/[*_`]/g, "")
    .replace(/^plan:\s*/i, "")
    .trim()
  return plain.slice(0, 80) || "Plan"
}

/** The plan without the heading its title already shows. */
export function planBody(text: string): string {
  return text.trimStart().replace(/^# .*(\n+|$)/, "")
}
