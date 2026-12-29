import { Skeleton } from "@repo/ui/components/skeleton"
import { useLayoutEffect, useRef } from "react"

import { GuestComposer } from "@/guest/guest-composer"
import { GuestTurn } from "@/guest/guest-turn"
import { GuestWaiting } from "@/guest/guest-waiting"
import type { GuestFrame } from "@/models/guest"

interface Props {
  frame: GuestFrame | undefined
  shareId: string
}

/** How close to the end the guest must be for new text to keep it in view. */
const FOLLOWS_PX = 120

function until(at: number): string {
  return new Date(at).toLocaleString(undefined, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  })
}

/** The shared chat as it goes, and what the guest writes. */
export function GuestChat({ frame, shareId }: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  const isFollowing = useRef(true)
  const chat = frame?.chat
  const messages = frame?.share.messages ?? []
  const waiting = messages.filter(({ status }) => status === "pending")
  const waitingBytes = waiting.reduce(
    (total, { files }) =>
      total + files.reduce((sum, { size }) => sum + size, 0),
    0
  )

  // New text keeps the end in view, unless the guest scrolled up to read.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on each frame
  useLayoutEffect(() => {
    const element = scroller.current
    if (element && isFollowing.current) element.scrollTop = element.scrollHeight
  }, [frame])

  return (
    <div className="flex h-svh flex-col">
      <header className="flex shrink-0 items-center gap-3 border-b px-4 py-3 sm:px-6">
        <div className="min-w-0 flex-1">
          {chat ? (
            <h1 className="truncate font-medium">{chat.title}</h1>
          ) : (
            <Skeleton className="h-5 w-48" />
          )}
          <p className="truncate text-xs text-muted-foreground">
            {frame
              ? `Shared with you until ${until(frame.share.expiresAt)}`
              : "Connecting…"}
          </p>
        </div>
        {chat?.isWorking && (
          <span className="shrink-0 shimmer text-xs text-muted-foreground">
            Agent is working
          </span>
        )}
      </header>
      <div
        className="min-h-0 flex-1 scroll-fade overflow-y-auto"
        onScroll={(event) => {
          const element = event.currentTarget
          isFollowing.current =
            element.scrollHeight - element.scrollTop - element.clientHeight <
            FOLLOWS_PX
        }}
        ref={scroller}
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-6 sm:px-6">
          {!chat ? (
            <div aria-busy="true" className="flex flex-col gap-4" role="status">
              <span className="sr-only">Loading the chat</span>
              <Skeleton className="ml-auto h-10 w-2/3 rounded-2xl" />
              <Skeleton className="h-4 w-5/6" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          ) : (
            <>
              {chat.earlier > 0 && (
                <p className="text-center text-xs text-muted-foreground">
                  {chat.earlier === 1
                    ? "1 earlier message isn’t shown"
                    : `${chat.earlier} earlier messages aren’t shown`}
                </p>
              )}
              {chat.turns.length === 0 && (
                <p className="py-12 text-center text-sm text-muted-foreground">
                  Nothing was said here yet.
                </p>
              )}
              {chat.turns.map((turn) => (
                <GuestTurn key={turn.id} shareId={shareId} turn={turn} />
              ))}
            </>
          )}
          <GuestWaiting messages={messages} />
        </div>
      </div>
      <div className="mx-auto w-full max-w-3xl shrink-0 px-4 pb-4 sm:px-6">
        <GuestComposer
          shareId={shareId}
          waiting={waiting.length}
          waitingBytes={waitingBytes}
        />
      </div>
    </div>
  )
}
