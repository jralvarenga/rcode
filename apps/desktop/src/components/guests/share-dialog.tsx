import { Avatar, AvatarFallback } from "@repo/ui/components/avatar"
import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Spinner } from "@repo/ui/components/spinner"
import { type ReactNode, useState } from "react"

import {
  useChatShare,
  useCreateShare,
  useStopShare,
} from "@/hooks/guests/use-guest-shares"
import { useSettings } from "@/hooks/use-settings"
import { showError } from "@/lib/errors"
import {
  closeShareDialog,
  type ShareTarget,
  useShareDialog,
} from "@/lib/guests/dialog"
import type { GuestLink, GuestReach } from "@/models/guest"

/** Where a link opens, and what that means for the person. */
const reaches: Record<GuestReach, { where: string; detail: string }> = {
  connect: {
    where: "Opens anywhere",
    detail: "Encrypted, through T3 Connect.",
  },
  tailscale: {
    where: "Opens on your Tailscale network",
    detail: "Your guest has to be on it too.",
  },
  local: {
    where: "Opens on this Wi-Fi or network only",
    detail: "It isn’t encrypted, so use a network you trust.",
  },
}

/** Shares one chat with a guest in their browser (FR-RM-5). */
export function ShareDialog() {
  const chat = useShareDialog((state) => state.chat)
  // Keeps the last one on screen while it animates out.
  const [last, setLast] = useState(chat)
  if (chat && chat !== last) setLast(chat)
  if (!last) return null
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) closeShareDialog()
      }}
      open={chat !== undefined}
    >
      <DialogContent className="rounded-2xl motion-reduce:animate-none sm:max-w-[27rem]">
        <ShareForm chat={last} key={last.id} />
      </DialogContent>
    </Dialog>
  )
}

interface Props {
  chat: ShareTarget
}

function until(at: number): string {
  return new Date(at).toLocaleString(undefined, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  })
}

function ShareForm({ chat }: Props) {
  const share = useChatShare(chat.id)
  const create = useCreateShare()
  const stop = useStopShare()
  const settings = useSettings()
  // Only Rust has the token after this, so the link shows once.
  const [link, setLink] = useState<GuestLink>()
  const isBusy = create.isPending || stop.isPending
  const fresh = link && share?.shareId === link.share.shareId ? link : undefined

  function openRemote(): void {
    closeShareDialog()
    settings.open("remote")
  }

  function makeLink(): void {
    create.mutate(
      { chatId: chat.id, title: chat.title },
      { onSuccess: setLink }
    )
  }

  const stopButton = share && (
    <Button
      className="mr-auto -ml-3 text-muted-foreground"
      disabled={isBusy}
      onClick={() =>
        stop.mutate(chat.id, { onSuccess: () => setLink(undefined) })
      }
      type="button"
      variant="ghost"
    >
      {stop.isPending && <Spinner />}
      Stop sharing
    </Button>
  )

  if (fresh) {
    return (
      <FreshLink link={fresh} onOpenRemote={openRemote}>
        {stopButton}
      </FreshLink>
    )
  }
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex min-w-0 flex-col gap-1.5 pr-8">
        <DialogTitle className="text-lg">
          {share ? "This chat is shared" : "Share this chat"}
        </DialogTitle>
        <DialogDescription className="wrap-anywhere">
          {share
            ? `Your guest follows “${chat.title}”, and you approve what they write.`
            : `Invite someone to follow “${chat.title}” in their browser.`}
        </DialogDescription>
      </div>
      {share ? (
        <div className="flex items-center gap-3">
          <Avatar size="lg">
            <AvatarFallback className="font-medium text-foreground">
              {share.guestName?.slice(0, 1).toUpperCase() ?? "?"}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="truncate font-medium">
              {share.guestName ?? "Nobody has opened the link yet"}
            </p>
            <p className="text-muted-foreground">
              Has access until {until(share.expiresAt)}
            </p>
          </div>
        </div>
      ) : (
        <dl className="flex flex-col gap-4">
          <Fact term="They see only this chat">
            Not your other chats, files, terminals or settings.
          </Fact>
          <Fact term="You approve what they write">
            Their messages reach the agent when you send them on.
          </Fact>
          <Fact term="It ends after 24 hours">
            Or when you stop sharing. The link works in one browser.
          </Fact>
        </dl>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {stopButton}
        <Button
          className={share ? undefined : "w-full"}
          disabled={isBusy}
          onClick={makeLink}
          size={share ? "default" : "lg"}
          type="button"
          variant={share ? "outline" : "default"}
        >
          {create.isPending && <Spinner />}
          {share ? "Replace the link" : "Create link"}
        </Button>
      </div>
    </div>
  )
}

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="font-medium">{term}</dt>
      <dd className="text-muted-foreground">{children}</dd>
    </div>
  )
}

interface FreshLinkProps {
  link: GuestLink
  onOpenRemote: () => void
  /** What else can be done, beside Copy. */
  children: ReactNode
}

/** The link just made. It's shown this once, so copying it is the one action. */
function FreshLink({ link, onOpenRemote, children }: FreshLinkProps) {
  const [isCopied, setCopied] = useState(false)
  const { where, detail } = reaches[link.reach]

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(link.url)
      setCopied(true)
    } catch (error) {
      showError(error, "Couldn’t copy the link")
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex min-w-0 flex-col gap-1.5 pr-8">
        <DialogTitle className="text-lg">Your link is ready</DialogTitle>
        <DialogDescription>
          Send it to your guest now. rcode can’t show it again.
        </DialogDescription>
      </div>
      <input
        aria-label="Guest link"
        className="h-12 w-full min-w-0 rounded-xl bg-muted px-4 font-mono text-[13px] text-ellipsis outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        onFocus={(event) => event.currentTarget.select()}
        readOnly
        value={link.url}
      />
      <div className="flex flex-col gap-0.5">
        <p className="font-medium">{where}</p>
        <p className="text-muted-foreground">
          {detail}
          {link.reach === "local" && (
            <>
              {" "}
              <button
                className="rounded-sm text-foreground underline underline-offset-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                onClick={onOpenRemote}
                type="button"
              >
                Make links open anywhere
              </button>
            </>
          )}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {children}
        <Button className="min-w-28" onClick={() => void copy()} type="button">
          <span aria-live="polite">{isCopied ? "Copied" : "Copy link"}</span>
        </Button>
      </div>
    </div>
  )
}
