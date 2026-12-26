import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Spinner } from "@repo/ui/components/spinner"
import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group"
import { cn } from "@repo/ui/lib/utils"
import {
  Check,
  ChevronDown,
  Clock,
  Copy,
  Shield,
  TriangleAlert,
} from "lucide-react"
import { type RefObject, useState } from "react"

import { useHasPassed } from "@/hooks/remote/use-has-passed"
import { showError } from "@/lib/errors"
import type { RemotePairing } from "@/models/remote"

interface Props {
  pairing: RemotePairing
  isOpen: boolean
  isRenewing: boolean
  onRenew: () => void
  onClose: () => void
  returnFocus: RefObject<HTMLButtonElement | null>
}

const kinds = {
  tailscale: {
    name: "Tailscale",
    detail: "Both devices need to be on your Tailscale network.",
    Icon: Shield,
  },
  local: {
    name: "Local network",
    detail: "This connection is unencrypted. Use a trusted local network.",
    Icon: TriangleAlert,
  },
}

/** Shows the QR code first, with manual connection details below it. */
export function PairingCode({
  pairing,
  isOpen,
  isRenewing,
  onRenew,
  onClose,
  returnFocus,
}: Props) {
  const { code, expiresAt, links } = pairing
  const [host, setHost] = useState<string>()
  const [copied, setCopied] = useState<string>()
  const isExpired = useHasPassed(expiresAt)
  const link = links.find((link) => link.host === host) ?? links[0]
  const network = link && kinds[link.kind]

  async function copy(url: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(url)
    } catch (error) {
      showError(error, "Couldn’t copy the link")
    }
  }

  const until = new Date(expiresAt).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  })

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        className="max-h-[calc(100svh-3rem)] gap-0 overflow-hidden rounded-2xl p-0 shadow-xl sm:max-w-[28rem]"
        finalFocus={() => returnFocus.current}
        initialFocus="content"
      >
        <div className="min-h-0 scroll-fade overflow-y-auto overscroll-contain">
          <DialogHeader className="items-center gap-2 px-11 pt-6 pb-4 text-center">
            <DialogTitle className="text-xl tracking-tight">
              Pair with T3 Code
            </DialogTitle>
            <DialogDescription>
              {link
                ? "Scan with your phone’s camera to open T3 Code."
                : "Connect this computer to a network to pair a device."}
            </DialogDescription>
          </DialogHeader>
          {link && network ? (
            <>
              <div className="mx-4 flex flex-col items-center gap-3 rounded-xl border bg-muted/45 px-3 py-4">
                {links.length > 1 && (
                  <ToggleGroup
                    aria-label="Connection"
                    className="flex-wrap justify-center"
                    onValueChange={([next]) => next && setHost(next)}
                    size="sm"
                    value={[link.host]}
                    variant="outline"
                  >
                    {links.map(({ kind, host }) => (
                      <ToggleGroupItem key={host} value={host}>
                        {links.filter((item) => item.kind === kind).length > 1
                          ? new URL(host).hostname
                          : kinds[kind].name}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                )}
                <div
                  className={cn(
                    "grid aspect-square w-full max-w-64 place-items-center overflow-hidden rounded-lg ring-1 ring-foreground/10",
                    isExpired
                      ? "bg-card text-card-foreground"
                      : "bg-white text-black shadow-sm"
                  )}
                >
                  {isExpired ? (
                    <div className="flex flex-col items-center gap-3">
                      <Clock aria-hidden="true" className="size-7" />
                      <p role="status" className="font-medium">
                        Code expired
                      </p>
                      <Button
                        disabled={isRenewing}
                        onClick={onRenew}
                        size="sm"
                        variant="outline"
                      >
                        {isRenewing && <Spinner />}
                        New code
                      </Button>
                    </div>
                  ) : (
                    <svg
                      aria-label="Pairing QR code"
                      className="size-full"
                      role="img"
                      shapeRendering="crispEdges"
                      viewBox={`-4 -4 ${link.qrSize + 8} ${link.qrSize + 8}`}
                    >
                      <path d={link.qrPath} fill="currentColor" />
                    </svg>
                  )}
                </div>
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <network.Icon
                    aria-hidden="true"
                    className="size-3.5 shrink-0"
                  />
                  {network.detail}
                </p>
                {!isExpired && (
                  <p
                    className="font-mono text-xs text-muted-foreground"
                    role="status"
                  >
                    One use · Expires at {until}
                  </p>
                )}
              </div>
              <details className="group mx-4 mt-2 mb-3">
                <summary className="flex cursor-pointer list-none items-center justify-between rounded-lg px-3 py-2.5 font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                  Enter details manually
                  <ChevronDown
                    aria-hidden="true"
                    className="size-4 text-muted-foreground group-open:rotate-180"
                  />
                </summary>
                <div className="flex flex-col items-start gap-3 px-3 pt-2 pb-1">
                  <p className="text-xs text-muted-foreground">
                    Add an environment in T3 Code using this address and code.
                  </p>
                  <dl className="grid w-full grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 rounded-lg bg-muted px-3 py-2.5 text-xs">
                    <dt className="text-muted-foreground">Address</dt>
                    <dd className="font-mono wrap-anywhere select-text">
                      {link.host}
                    </dd>
                    <dt className="text-muted-foreground">Code</dt>
                    <dd className="font-mono wrap-anywhere select-text">
                      {isExpired ? "Expired" : code}
                    </dd>
                  </dl>
                  {!isExpired && (
                    <Button
                      onClick={() => void copy(link.url)}
                      size="sm"
                      variant="outline"
                    >
                      {copied === link.url ? <Check /> : <Copy />}
                      {copied === link.url ? "Link copied" : "Copy link"}
                    </Button>
                  )}
                </div>
              </details>
            </>
          ) : (
            <div className="flex justify-center px-4 pb-6">
              <Button
                disabled={isRenewing}
                onClick={onRenew}
                size="sm"
                variant="outline"
              >
                {isRenewing && <Spinner />}
                Try again
              </Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
