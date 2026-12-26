import { Button } from "@repo/ui/components/button"
import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group"
import { Copy } from "lucide-react"
import { useState } from "react"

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
    detail: "Works from anywhere your Tailscale network reaches, encrypted.",
  },
  local: {
    name: "This network",
    detail:
      "Works on the same Wi-Fi and isn’t encrypted, so only use it on a network you trust.",
  },
}

/** The code that pairs one device, to scan or to type, for each address. */
export function PairingCode({ pairing, isRenewing, onRenew, onClose }: Props) {
  const { code, expiresAt, links } = pairing
  const [host, setHost] = useState<string>()
  const isExpired = useHasPassed(expiresAt)
  const link = links.find((link) => link.host === host) ?? links[0]

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url)
    } catch (error) {
      showError(error, "Couldn’t copy the link")
    }
  }

  if (!link) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border px-4 py-4">
        <p className="text-muted-foreground" role="status">
          This computer isn’t on a network. Connect it, then try again.
        </p>
        <Button onClick={onRenew} size="sm" variant="outline">
          Try again
        </Button>
      </div>
    )
  }

  const until = new Date(expiresAt).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  })
  return (
    <div className="flex flex-wrap gap-5 rounded-xl border p-4">
      {/* Cameras need dark on light, whatever the theme is. */}
      <svg
        aria-label="Pairing QR code"
        className="size-44 shrink-0 rounded-lg bg-white p-3 text-black"
        role="img"
        shapeRendering="crispEdges"
        style={{ opacity: isExpired ? 0.1 : 1 }}
        viewBox={`0 0 ${link.qrSize} ${link.qrSize}`}
      >
        <path d={link.qrPath} fill="currentColor" />
      </svg>
      <div className="flex min-w-60 flex-1 flex-col gap-3">
        {links.length > 1 && (
          <ToggleGroup
            aria-label="Address"
            className="flex-wrap"
            onValueChange={([next]) => next && setHost(next)}
            size="sm"
            value={[link.host]}
            variant="outline"
          >
            {links.map(({ kind, host }) => (
              <ToggleGroupItem key={host} value={host}>
                {kinds[kind].name}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
        <p className="text-muted-foreground">
          Scan it with your phone, or add an environment in T3 Code with this
          address and code. {kinds[link.kind].detail}
        </p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">Address</dt>
          <dd className="font-mono wrap-anywhere select-text">{link.host}</dd>
          <dt className="text-muted-foreground">Code</dt>
          <dd className="font-mono wrap-anywhere select-text">
            {isExpired ? "Expired" : code}
          </dd>
        </dl>
        <p className="text-xs text-muted-foreground" role="status">
          {isExpired
            ? "This code expired."
            : `Pairs one device, until ${until}.`}
        </p>
        <div className="flex gap-1.5">
          {isExpired ? (
            <Button
              disabled={isRenewing}
              onClick={onRenew}
              size="sm"
              variant="outline"
            >
              New code
            </Button>
          ) : (
            <Button
              onClick={() => void copy(link.url)}
              size="sm"
              variant="outline"
            >
              <Copy />
              Copy link
            </Button>
          )}
          <Button onClick={onClose} size="sm" variant="ghost">
            Close
          </Button>
        </div>
      </div>
    </div>
  )
}
