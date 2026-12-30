import { changeDraft } from "@/lib/chat/drafts"
import {
  modeMentions,
  readTokens,
  toToken,
  withoutModes,
} from "@/lib/chat/mentions"
import { useChatStore } from "@/lib/chat/store"
import type { Draft } from "@/models/chat"

/**
 * T3 Code's plan mode is rcode's Plan, picked in a chat's composer. A chat
 * plans while its draft starts with that token, on this computer and on every
 * device, so turning it on anywhere shows everywhere.
 */

/** Whether what is written in a chat goes out as a plan. */
export function isPlanning(draft: Draft | undefined): boolean {
  if (!draft?.mentions?.some(({ kind }) => kind === "mode")) return false
  return readTokens(draft.text, draft.mentions).mode === "plan"
}

let readFrom: Record<string, Draft> | undefined
let planning: ReadonlySet<string> = new Set()

/** The chats that plan. The same set until one starts or stops. */
export function planningChats(
  drafts: Record<string, Draft> = useChatStore.getState().drafts
): ReadonlySet<string> {
  if (drafts === readFrom) return planning
  readFrom = drafts
  const found = Object.entries(drafts)
    .filter(([, draft]) => isPlanning(draft))
    .map(([chatId]) => chatId)
  const isSame =
    found.length === planning.size && found.every((id) => planning.has(id))
  if (!isSame) planning = new Set(found)
  return planning
}

/** Turns plan mode on or off for a chat, keeping what is written. */
export function setPlanning(chatId: string, isOn: boolean): void {
  const draft = useChatStore.getState().drafts[chatId]
  if (isPlanning(draft) === isOn) return
  const mentions = draft?.mentions ?? []
  const rest = withoutModes(draft?.text ?? "", mentions).replace(/^\s+/, "")
  const others = mentions.filter(({ kind }) => kind !== "mode")
  if (!isOn) {
    changeDraft(chatId, { text: rest, mentions: others })
    return
  }
  const plan = modeMentions.plan
  changeDraft(chatId, {
    text: `${toToken(plan)} ${rest}`,
    mentions: [...others, plan],
  })
}
