import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Spinner } from "@repo/ui/components/spinner"
import { Check, Copy } from "lucide-react"
import { useState } from "react"

import { useHasPassed } from "@/hooks/remote/use-has-passed"
import { showError } from "@/lib/errors"
import type { RemotePairing } from "@/models/remote"

interface Props {
  pairing: RemotePairing
  isOpen: boolean
  isRenewing: boolean
  onRenew: () => void
  onClose: () => void
}

const networks = {
  tailscale: "Over Tailscale",
  local: "On your local network, unencrypted",
}

/** The link that lets another computer use this one, once. */
export function ComputerLink({
  pairing,
  isOpen,
  isRenewing,
  onRenew,
  onClose,
}: Props) {
  const { links, expiresAt } = pairing
  const [copied, setCopied] = useState<string>()
  const isExpired = useHasPassed(expiresAt)

  async function copy(url: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(url)
    } catch (error) {
      showError(error, "Couldn’t copy the link")
    }
  }

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      open={isOpen}
    >
      <DialogContent className="gap-4 motion-reduce:animate-none sm:max-w-md">
        <div className="flex flex-col gap-1.5">
          <DialogTitle>Pair a computer</DialogTitle>
          <DialogDescription>
            In rcode on the other computer, open Settings → Remote access,
            choose “Add computer” and paste this link. That computer can then
            run agents on this one.
          </DialogDescription>
        </div>
        {isExpired || !links.length ? (
          <div className="flex items-center justify-between gap-3 text-sm">
            <p className="text-muted-foreground" role="status">
              {isExpired
                ? "This link expired."
                : "Connect this computer to a network first."}
            </p>
            <Button
              disabled={isRenewing}
              onClick={onRenew}
              size="sm"
              variant="outline"
            >
              {isRenewing && <Spinner />}
              {isExpired ? "New link" : "Try again"}
            </Button>
          </div>
        ) : (
          <ul className="divide-y overflow-hidden rounded-xl border">
            {links.map(({ url, host, kind }) => (
              <li className="flex items-center gap-3 px-4 py-3" key={url}>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-xs">
                    {host.replace("http://", "")}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {networks[kind]}
                  </p>
                </div>
                <Button
                  onClick={() => void copy(url)}
                  size="sm"
                  variant="outline"
                >
                  {copied === url ? <Check /> : <Copy />}
                  {copied === url ? "Copied" : "Copy link"}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
