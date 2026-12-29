import { Bubble, BubbleContent } from "@repo/ui/components/bubble"
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@repo/ui/components/trace"
import {
  Bot,
  Brain,
  Circle,
  CircleCheck,
  CircleDot,
  FilePen,
  FileText,
  Globe,
  LayoutTemplate,
  Paperclip,
  Search,
  Terminal,
  UserRound,
  Wrench,
} from "lucide-react"
import { memo } from "react"

import { fileUrl } from "@/guest/api"
import { GuestMarkdown } from "@/guest/guest-markdown"
import type { GuestPart, GuestTurn as Turn } from "@/models/guest"

const tools = {
  command: { icon: Terminal, done: "Ran", running: "Running" },
  edit: { icon: FilePen, done: "Edited", running: "Editing" },
  read: { icon: FileText, done: "Read", running: "Reading" },
  search: { icon: Search, done: "Searched for", running: "Searching for" },
  web: { icon: Globe, done: "Looked up", running: "Looking up" },
  agent: { icon: Bot, done: "Subagent", running: "Subagent" },
  other: { icon: Wrench, done: "Used", running: "Using" },
} as const

const stepIcons = { pending: Circle, running: CircleDot, done: CircleCheck }

interface PartProps {
  part: GuestPart
}

function GuestPartView({ part }: PartProps) {
  switch (part.type) {
    case "text":
      return <GuestMarkdown text={part.text} />
    case "thinking":
      return part.text.trim() ? (
        <TraceCollapsible>
          <TraceCollapsibleTrigger>
            <TraceLine>
              <TraceIcon>
                <Brain />
              </TraceIcon>
              <TraceTitle>Thought</TraceTitle>
            </TraceLine>
          </TraceCollapsibleTrigger>
          <TraceCollapsibleContent>
            <GuestMarkdown isQuiet text={part.text} />
          </TraceCollapsibleContent>
        </TraceCollapsible>
      ) : null
    case "notice":
      return <p className="text-sm text-muted-foreground">{part.text}</p>
    case "planDocument":
      return (
        <div className="rounded-xl border bg-card px-4 py-3">
          <p className="mb-2 text-xs font-medium text-muted-foreground">Plan</p>
          <GuestMarkdown text={part.text} />
        </div>
      )
    case "plan":
      return (
        <ul className="flex flex-col gap-1.5 text-sm">
          {part.steps.map((step, index) => {
            const Icon = stepIcons[step.status]
            return (
              <li
                className={
                  step.status === "done"
                    ? "flex gap-2 text-muted-foreground line-through"
                    : "flex gap-2"
                }
                // Steps have no ids, and only their text changes.
                // biome-ignore lint/suspicious/noArrayIndexKey: see above
                key={index}
              >
                <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <span>{step.text}</span>
              </li>
            )
          })}
        </ul>
      )
    case "html":
      return (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <LayoutTemplate aria-hidden="true" className="size-4 shrink-0" />
          Showed a page in rcode: {part.title}
        </p>
      )
    case "tool": {
      const style = tools[part.kind]
      const Icon = style.icon
      const verb =
        part.status === "running"
          ? style.running
          : part.status === "declined"
            ? "Declined"
            : style.done
      const line = (
        <TraceLine
          status={
            part.status === "running"
              ? "running"
              : part.status === "failed"
                ? "error"
                : undefined
          }
        >
          <TraceIcon>
            <Icon />
          </TraceIcon>
          <TraceTitle className="min-w-0 truncate">
            {verb} <span className="font-mono text-xs">{part.subject}</span>
          </TraceTitle>
        </TraceLine>
      )
      if (!part.output?.trim()) return line
      return (
        <TraceCollapsible>
          <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
          <TraceCollapsibleContent>
            <div className="mt-1 rounded-lg border bg-muted/40">
              <pre className="max-h-64 scroll-fade overflow-auto p-3 font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap">
                {part.output}
              </pre>
            </div>
          </TraceCollapsibleContent>
        </TraceCollapsible>
      )
    }
  }
}

interface Props {
  turn: Turn
  shareId: string
}

/** One message and the agent's answer, as a guest sees them. */
export const GuestTurn = memo(function GuestTurn({ turn, shareId }: Props) {
  const { prompt, parts, status } = turn
  return (
    <section className="flex flex-col gap-4">
      {prompt && (
        <div className="flex flex-col items-end gap-1.5">
          {prompt.guest && (
            <p className="flex max-w-[85%] items-center gap-1.5 px-1 text-xs text-muted-foreground">
              <UserRound aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="truncate">From {prompt.guest} (guest)</span>
            </p>
          )}
          {prompt.files.length > 0 && (
            <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
              {prompt.files.map((file) =>
                file.isImage ? (
                  <a
                    href={fileUrl(shareId, file.id)}
                    key={file.id}
                    rel="noopener"
                    target="_blank"
                  >
                    <img
                      alt={file.name}
                      className="h-24 max-w-48 rounded-lg border object-cover"
                      src={fileUrl(shareId, file.id)}
                    />
                  </a>
                ) : (
                  <a
                    className="flex max-w-56 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs text-muted-foreground hover:text-foreground"
                    download={file.name}
                    href={fileUrl(shareId, file.id)}
                    key={file.id}
                  >
                    <Paperclip
                      aria-hidden="true"
                      className="size-3.5 shrink-0"
                    />
                    <span className="truncate">{file.name}</span>
                  </a>
                )
              )}
            </div>
          )}
          {prompt.text && (
            <Bubble align="end" variant="muted">
              <BubbleContent className="max-w-[85vw] rounded-2xl px-3.5 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap sm:max-w-xl">
                {prompt.text}
              </BubbleContent>
            </Bubble>
          )}
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-3">
        {parts.map((part, index) => (
          // Parts only grow at the end, and have no ids of their own here.
          // biome-ignore lint/suspicious/noArrayIndexKey: see above
          <GuestPartView key={index} part={part} />
        ))}
        {status === "running" && !parts.length && (
          <p className="shimmer text-sm text-muted-foreground">Working…</p>
        )}
        {status === "failed" && (
          <p className="text-sm text-destructive">This reply failed.</p>
        )}
        {status === "interrupted" && (
          <p className="text-sm text-muted-foreground">Stopped.</p>
        )}
      </div>
    </section>
  )
})
