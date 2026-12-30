// What a guest sees of a shared chat (FR-RM-5): an allow-list, so a field
// added to chats later stays out until someone adds it here.
import type { ChatTurn, Conversation, ReplyPart } from "@/models/chat"
import type { GuestFile, GuestPart, GuestTurn, GuestView } from "@/models/guest"

/** Turns a guest sees, the latest. */
export const GUEST_TURNS = 40
/** Characters of a tool's output a guest sees, its end. */
const MOST_OUTPUT = 4000
/** Characters of any one text a guest sees. */
const MOST_TEXT = 60_000

/** A chat's file a guest may open, and rcode's copy of it. */
export type SharedFile = { id: string; saved: string; name: string }

/** What a guest may see of a chat, and the files it names. */
export type GuestProjection = { view: GuestView; files: SharedFile[] }

const SECRET_REFERENCE =
  /\b([A-Za-z_][A-Za-z0-9_]{0,63}) \(saved in `[^`\r\n]+`; read it inside commands and never print it\)/g
/** A home folder on macOS, Linux or Windows. */
const HOME = /(?:\/Users|\/home|[A-Za-z]:\\Users)[\\/][^\\/\s`'"]+/g

/**
 * Takes out of a text what only the person should see: where the chat's
 * folders and the person's home are, and where its saved keys are.
 */
export function hidePaths(text: string, folders: readonly string[]): string {
  let hidden = text.replace(SECRET_REFERENCE, "$1 (a saved key)")
  const longestFirst = [...new Set(folders)]
    .filter((folder) => folder.length > 1)
    .sort((a, b) => b.length - a.length)
  for (const folder of longestFirst) {
    hidden = hidden.split(`${folder}/`).join("").split(folder).join(".")
  }
  return hidden.replace(HOME, "~")
}

function cut(text: string, most: number, fromEnd = false): string {
  if (text.length <= most) return text
  return fromEnd ? `…${text.slice(-most)}` : `${text.slice(0, most)}…`
}

function partOf(
  part: ReplyPart,
  hide: (text: string) => string
): GuestPart | undefined {
  switch (part.type) {
    case "text":
    case "thinking":
    case "planDocument":
    case "notice":
      return { type: part.type, text: cut(hide(part.text), MOST_TEXT) }
    case "plan":
      return {
        type: "plan",
        steps: part.steps.map(({ text, status }) => ({
          text: hide(text),
          status,
        })),
      }
    case "tool": {
      const { kind, subject, status, output, parentId } = part.tool
      // A subagent's own steps stay inside it.
      if (parentId) return undefined
      return {
        type: "tool",
        kind,
        subject: cut(hide(subject), 500),
        status,
        output: output === null ? null : cut(hide(output), MOST_OUTPUT, true),
      }
    }
    case "html":
      return { type: "html", title: hide(part.title) }
    case "subagentText":
      return undefined
  }
}

function turnOf(
  turn: ChatTurn,
  hide: (text: string) => string,
  files: SharedFile[]
): GuestTurn {
  const { prompt } = turn
  return {
    id: turn.id,
    status: turn.status,
    prompt: prompt
      ? {
          text: cut(hide(prompt.text), MOST_TEXT),
          guest: prompt.guest?.name ?? null,
          files: prompt.attachments.flatMap((attachment): GuestFile[] => {
            // One still being copied can't be opened yet.
            if (!attachment.saved) return []
            files.push({
              id: attachment.id,
              saved: attachment.saved,
              name: attachment.name,
            })
            return [
              {
                id: attachment.id,
                name: attachment.name,
                isImage: attachment.kind === "image",
              },
            ]
          }),
        }
      : null,
    parts: turn.parts.flatMap((part) => partOf(part, hide) ?? []),
  }
}

/** What a guest may see of a chat now. */
export function toGuestView(
  chat: Pick<Conversation, "title" | "turns" | "folder" | "worktree">
): GuestProjection {
  const folders = [chat.folder, chat.worktree].filter(
    (folder): folder is string => Boolean(folder)
  )
  const hide = (text: string) => hidePaths(text, folders)
  const files: SharedFile[] = []
  const shown = chat.turns.slice(-GUEST_TURNS)
  return {
    view: {
      title: hide(chat.title),
      isWorking: chat.turns.at(-1)?.status === "running",
      earlier: chat.turns.length - shown.length,
      turns: shown.map((turn) => turnOf(turn, hide, files)),
    },
    files,
  }
}
