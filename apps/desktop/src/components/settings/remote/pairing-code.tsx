import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group"
import {
  Check,
  Clock,
  Copy,
  ScanLine,
  Shield,
  TriangleAlert,
  X,
} from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"

import { useHasPassed } from "@/hooks/remote/use-has-passed"
import { showError } from "@/lib/errors"
import type { RemotePairing } from "@/models/remote"

interface Props {
  pairing: RemotePairing
  isRenewing: boolean
  onRenew: () => void
  onClose: () => void
}

const kinds = {
  tailscale: {
    name: "Tailscale",
    detail: "Use this address when both devices are on your Tailscale network.",
    Icon: Shield,
  },
  local: {
    name: "Local network",
    detail:
      "Use a trusted Wi-Fi or wired network. This connection is unencrypted.",
    Icon: TriangleAlert,
  },
}

/** Pairs one device over the selected connection, by QR code or manual setup. */
export function PairingCode({ pairing, isRenewing, onRenew, onClose }: Props) {
  const title = useId()
  const panel = useRef<HTMLElement>(null)

  useEffect(() => {
    panel.current?.focus({ preventScroll: true })
    panel.current?.scrollIntoView({ block: "nearest" })
  }, [])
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
    <section
      aria-labelledby={title}
      className="scroll-my-5 overflow-hidden rounded-2xl border outline-none focus-visible:ring-2 focus-visible:ring-ring"
      ref={panel}
      tabIndex={-1}
    >
      <header className="flex items-center gap-2 border-b bg-muted/40 px-4 py-2.5">
        <ScanLine aria-hidden="true" className="size-4 text-muted-foreground" />
        <h4 className="flex-1 font-medium" id={title}>
          Pair with T3 Code
        </h4>
        <Button
          aria-label="Close pairing"
          onClick={onClose}
          size="icon-sm"
          variant="ghost"
        >
          <X />
        </Button>
      </header>
      {link && network ? (
        <>
          <div className="flex flex-col gap-4 p-4 @min-[28rem]:flex-row @min-[28rem]:items-start">
            <div className="flex shrink-0 flex-col items-center gap-2">
              <div className="grid size-36 place-items-center rounded-xl border bg-muted/40 p-1.5">
                {isExpired ? (
                  <Clock
                    aria-hidden="true"
                    className="size-8 text-muted-foreground"
                  />
                ) : (
                  <svg
                    aria-label="Pairing QR code"
                    className="size-full rounded-lg bg-white p-2 text-black"
                    role="img"
                    shapeRendering="crispEdges"
                    viewBox={`0 0 ${link.qrSize} ${link.qrSize}`}
                  >
                    <path d={link.qrPath} fill="currentColor" />
                  </svg>
                )}
              </div>
              <p className="text-xs text-muted-foreground" role="status">
                {isExpired ? "Code expired" : `Valid until ${until}`}
              </p>
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <p className="leading-snug text-muted-foreground">
                Scan with your phone or enter the address and one-time code when
                adding an environment in T3 Code.
              </p>
              {links.length > 1 && (
                <ToggleGroup
                  aria-label="Connection"
                  className="flex-wrap"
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
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 rounded-lg bg-muted/60 px-3 py-2.5 text-xs">
                <dt className="text-muted-foreground">Address</dt>
                <dd className="font-mono wrap-anywhere select-text">
                  {link.host}
                </dd>
                <dt className="text-muted-foreground">Code</dt>
                <dd className="font-mono wrap-anywhere select-text">
                  {isExpired ? "Expired" : code}
                </dd>
              </dl>
            </div>
          </div>
          <footer className="flex flex-wrap items-center gap-3 border-t px-4 py-3">
            <p className="flex flex-1 basis-48 items-start gap-2 text-xs leading-relaxed text-muted-foreground">
              <network.Icon
                aria-hidden="true"
                className="mt-0.5 size-3.5 shrink-0"
              />
              {network.detail}
            </p>
            {isExpired ? (
              <Button disabled={isRenewing} onClick={onRenew} size="sm">
                {isRenewing && <Spinner />}
                New code
              </Button>
            ) : (
              <Button
                onClick={() => void copy(link.url)}
                size="sm"
                variant="outline"
              >
                {copied === link.url ? <Check /> : <Copy />}
                {copied === link.url ? "Link copied" : "Copy link"}
              </Button>
            )}
          </footer>
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <p className="text-muted-foreground" role="status">
            Connect this computer to a network to pair a device.
          </p>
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
    </section>
  )
}
