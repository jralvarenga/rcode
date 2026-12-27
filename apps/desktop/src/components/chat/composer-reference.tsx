import { cn } from "@repo/ui/lib/utils"
import {
  Box,
  File,
  Folder,
  Link,
  ListTodo,
  MessageCircle,
  Puzzle,
  Target,
  Terminal,
} from "lucide-react"
import type { Mention } from "@/models/chat"

export const referenceColors = {
  plan: "text-warning",
  ask: "text-success",
  goal: "text-nav-prs",
  skill: "text-nav-terminals",
  file: "text-nav-projects",
  folder: "text-warning",
  attach: "text-nav-prs",
  server: "text-watching",
  plugin: "text-nav-projects",
  command: "text-nav-terminals",
  chat: "text-link",
} as const

/** The shared mark for the same reference in the picker, draft and sent message. */
export function ReferenceIcon({
  mention,
  className,
}: {
  mention: Mention
  className?: string
}) {
  const icon = mention.icon
  const dark = mention.iconDark
  if (icon || dark) {
    return (
      <span
        aria-hidden="true"
        className={cn("inline-flex size-4 shrink-0", className)}
      >
        {icon && (
          <img
            alt=""
            className={cn(
              "size-full rounded-sm object-contain",
              dark && "dark:hidden"
            )}
            src={icon}
          />
        )}
        {dark && (
          <img
            alt=""
            className={cn(
              "size-full rounded-sm object-contain",
              icon && "hidden dark:block"
            )}
            src={dark}
          />
        )}
      </span>
    )
  }
  const glyphs = {
    plan: ListTodo,
    ask: MessageCircle,
    goal: Target,
    skill: Box,
    file: File,
    folder: Folder,
    server: Link,
    plugin: Puzzle,
    command: Terminal,
    chat: MessageCircle,
  }
  const kind =
    mention.kind === "mode"
      ? mention.id === "plan" || mention.id === "goal"
        ? mention.id
        : "ask"
      : mention.kind === "file" && mention.id.endsWith("/")
        ? "folder"
        : mention.kind
  const Icon = glyphs[kind]
  return (
    <Icon
      aria-hidden="true"
      className={cn("size-4 shrink-0", referenceColors[kind], className)}
    />
  )
}

/** Formats a CLI identifier for display without changing what gets sent. */
export function referenceLabel(name: string): string {
  return name
    .replace(/[-_]+/g, " ")
    .replace(/\b\p{L}/gu, (letter) => letter.toUpperCase())
}
