import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import { Spinner } from "@repo/ui/components/spinner"
import { Check, Copy, Globe, Shield, TriangleAlert } from "lucide-react"
import { useState } from "react"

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

const reaches: Record<
  GuestReach,
  { detail: string; Icon: typeof Globe; isWarning?: boolean }
> = {
  connect: {
    detail: "Opens from anywhere, over HTTPS through T3 Connect.",
    Icon: Globe,
  },
  tailscale: {
    detail: "Opens on your Tailscale network only.",
    Icon: Shield,
  },
  local: {
    detail:
      "Opens on your local network only, unencrypted. Share it on a network you trust.",
    Icon: TriangleAlert,
    isWarning: true,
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
      <DialogContent className="gap-4 motion-reduce:animate-none sm:max-w-md">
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

  function makeLink(): void {
    create.mutate(
      { chatId: chat.id, title: chat.title },
      { onSuccess: setLink }
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 flex-col gap-1.5">
        <DialogTitle>Share with a guest</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          Someone with the link can follow “{chat.title}” in their browser for
          24 hours and write messages. Theirs wait for you to send them to the
          agent.
        </DialogDescription>
      </div>
      {fresh ? (
        <FreshLink link={fresh} />
      ) : share ? (
        <div className="flex flex-col gap-0.5 rounded-lg border px-3 py-2.5 text-sm">
          <p className="font-medium">
            {share.guestName
              ? `Shared with ${share.guestName}`
              : "Nobody opened the link yet"}
          </p>
          <p className="text-muted-foreground">
            Until {until(share.expiresAt)}. A new link ends this one.
          </p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          The guest sees this chat only: no other chats, files, diffs, terminals
          or settings. The link works in one browser.
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {share && (
          <Button
            className="mr-auto"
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
        )}
        {fresh ? (
          <Button onClick={closeShareDialog} type="button">
            Done
          </Button>
        ) : (
          <>
            <Button
              onClick={() => {
                closeShareDialog()
                settings.open("remote")
              }}
              type="button"
              variant="ghost"
            >
              Remote access
            </Button>
            <Button disabled={isBusy} onClick={makeLink} type="button">
              {create.isPending && <Spinner />}
              {share ? "New link" : "Make link"}
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

function FreshLink({ link }: { link: GuestLink }) {
  const [isCopied, setCopied] = useState(false)
  const { detail, Icon, isWarning } = reaches[link.reach]

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(link.url)
      setCopied(true)
    } catch (error) {
      showError(error, "Couldn’t copy the link")
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <InputGroup>
        <InputGroupInput
          aria-label="Guest link"
          className="font-mono text-xs"
          onFocus={(event) => event.currentTarget.select()}
          readOnly
          value={link.url}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton onClick={() => void copy()} size="xs">
            {isCopied ? <Check /> : <Copy />}
            {isCopied ? "Copied" : "Copy"}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <p
        className={
          isWarning
            ? "flex items-start gap-2 text-xs text-warning"
            : "flex items-start gap-2 text-xs text-muted-foreground"
        }
      >
        <Icon aria-hidden="true" className="mt-px size-3.5 shrink-0" />
        {detail} Copy it now: rcode can’t show it again.
      </p>
    </div>
  )
}
