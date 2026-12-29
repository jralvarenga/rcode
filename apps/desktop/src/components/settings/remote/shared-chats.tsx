import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Spinner } from "@repo/ui/components/spinner"
import { Users } from "lucide-react"

import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useStopShare } from "@/hooks/guests/use-guest-shares"
import { useGuestShares } from "@/lib/guests/shares"
import { formatMoment } from "@/lib/orchestration/schedule"

/** The chats shared with guests (FR-RM-5), and a way to end each link. */
export function SharedChats() {
  const { shares, isLoaded } = useGuestShares()
  const stop = useStopShare()
  const { goTo } = useTabActions()

  return (
    <section className="flex flex-col gap-3">
      <header className="flex flex-col gap-1">
        <h3 className="text-base font-medium">Shared chats</h3>
        <p className="text-sm text-muted-foreground">
          Share a chat from its menu. Guests see that chat only, and what they
          write waits for you.
        </p>
      </header>
      {!isLoaded ? (
        <Skeleton className="h-16 rounded-xl" />
      ) : shares.length ? (
        <ul className="divide-y overflow-hidden rounded-xl border">
          {shares.map(({ shareId, chatId, title, guestName, expiresAt }) => {
            const isStopping = stop.isPending && stop.variables === chatId
            return (
              <li
                className="flex min-h-16 items-center gap-3 px-4 py-3"
                key={shareId}
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                  <Users aria-hidden="true" className="size-4" />
                </span>
                <button
                  className="min-w-0 flex-1 cursor-default rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  onClick={() => void goTo(chatId)}
                  type="button"
                >
                  <p className="truncate font-medium">{title}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {guestName ? `With ${guestName}` : "Link not opened yet"}
                    {" · "}
                    Ends {formatMoment(expiresAt)}
                  </p>
                </button>
                <Button
                  aria-label={`Stop sharing ${title}`}
                  disabled={isStopping}
                  onClick={() => stop.mutate(chatId)}
                  size="sm"
                  variant="ghost"
                >
                  {isStopping && <Spinner />}
                  Stop sharing
                </Button>
              </li>
            )
          })}
        </ul>
      ) : (
        <div className="flex items-center gap-3 rounded-xl border px-4 py-3.5">
          <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
            <Users aria-hidden="true" className="size-4" />
          </div>
          <p className="text-muted-foreground">No chats are shared.</p>
        </div>
      )}
    </section>
  )
}
