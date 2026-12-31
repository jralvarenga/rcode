import { Button } from "@repo/ui/components/button"
import { CornerDownRight, SquareArrowOutDownLeft, X } from "lucide-react"

import { BrowserCanvas } from "@/components/browser/browser-canvas"
import { DeviceScreen } from "@/components/devices/device-screen"
import type { Popout } from "@/lib/browser/popout-query"

interface Props {
  shown: Popout
  /** Goes back to the chat it's from, in rcode's window. */
  onReturn: () => void
  onClose: () => void
}

/** What the window over other apps shows. All of it drags the window. */
export function PopoutView({ shown, onReturn, onClose }: Props) {
  const { kind, title, from } = shown
  return (
    <main className="group relative h-svh overflow-hidden rounded-xl bg-muted text-foreground select-none">
      {kind === "browser" ? (
        <BrowserCanvas
          className="object-contain"
          label={title}
          popout={{ computer: shown.computer }}
          session={shown.session}
        />
      ) : (
        <DeviceScreen
          id={shown.id}
          isOverApps
          name={title}
          platform={shown.platform}
        />
      )}
      <div className="absolute inset-0 cursor-grab" data-tauri-drag-region />
      <div className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-border ring-inset" />
      <div className="pointer-events-none absolute inset-x-1.5 bottom-1.5 flex items-center gap-2 rounded-lg border bg-popover/90 py-1 pr-1 pl-2.5 text-popover-foreground opacity-0 shadow-lg backdrop-blur-xl transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 motion-reduce:transition-none">
        <span className="flex min-w-0 flex-1 flex-col text-xs">
          <span className="truncate">{title}</span>
          {from && (
            <span className="flex min-w-0 items-center gap-1 text-muted-foreground">
              <CornerDownRight aria-hidden="true" className="size-3 shrink-0" />
              <span className="truncate">From {from}</span>
            </span>
          )}
        </span>
        <Button
          aria-label="Back to the chat"
          className="pointer-events-auto"
          onClick={onReturn}
          size="icon-xs"
          title="Back to the chat"
          variant="ghost"
        >
          <SquareArrowOutDownLeft />
        </Button>
        <Button
          aria-label="Close"
          className="pointer-events-auto"
          onClick={onClose}
          size="icon-xs"
          title="Close"
          variant="ghost"
        >
          <X />
        </Button>
      </div>
    </main>
  )
}
