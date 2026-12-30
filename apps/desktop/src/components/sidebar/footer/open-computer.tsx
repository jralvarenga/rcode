import { Button } from "@repo/ui/components/button"
import { Monitor } from "lucide-react"

import { useOpenComputer } from "@/hooks/computers/use-computers"
import { useHost } from "@/lib/host/host"
import { isWeb } from "@/lib/host/web"

/** Says whose chats a window shows when they aren't this computer's, with a way
 * back. A browser has none. */
export function OpenComputer() {
  const computer = useHost((state) => state.computer)
  const goBack = useOpenComputer()
  if (!computer) return null
  return (
    <div className="flex h-8 items-center gap-2 rounded-lg bg-sidebar-accent/60 pr-1 pl-2 text-sm">
      <Monitor aria-hidden="true" className="size-4 shrink-0 text-watching" />
      <span className="min-w-0 flex-1 truncate" title={computer.name}>
        {computer.name}
      </span>
      {!isWeb && (
        <Button
          aria-label="Back to this computer"
          disabled={goBack.isPending}
          onClick={() => goBack.mutate([undefined])}
          size="xs"
          title="Back to this computer"
          variant="ghost"
        >
          Leave
        </Button>
      )}
    </div>
  )
}
