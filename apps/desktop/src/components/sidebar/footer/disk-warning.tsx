import { Button } from "@repo/ui/components/button"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { Separator } from "@repo/ui/components/separator"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import {
  CalendarClock,
  CircleCheck,
  Clock,
  type LucideIcon,
  TriangleAlert,
} from "lucide-react"
import { useEffect, useEffectEvent, useState } from "react"

import { FooterButton } from "@/components/sidebar/footer/footer-button"
import { useDiskSpace } from "@/hooks/storage/use-disk-space"
import { useNow } from "@/hooks/use-now"
import { useSettings } from "@/hooks/use-settings"
import { clearError, showWarning } from "@/lib/errors"
import {
  type DiskHide,
  diskWarning,
  dismissDisk,
  formatBytes,
} from "@/lib/storage/disk"
import { setDiskDismissal, useDiskWarningStore } from "@/lib/storage/dismissal"

const TITLE = "Almost out of disk space"
const TOAST_ID = "disk-space"

const hides: { hide: DiskHide; label: string; icon: LucideIcon }[] = [
  { hide: "untilClear", label: "Until it clears", icon: CircleCheck },
  { hide: "hour", label: "For 1 hour", icon: Clock },
  { hide: "tomorrow", label: "Until tomorrow", icon: CalendarClock },
]

/**
 * A warning icon at the foot of the sidebar while a disk rcode works on is
 * almost full, so the chats above never move. A toast explains what fails, and
 * the icon's popover opens Settings → Storage, or hides both for a while.
 */
export function DiskWarning() {
  const { open } = useSettings()
  const { data } = useDiskSpace()
  const stored = useDiskWarningStore((state) => state.dismissal)
  const [isOpen, setOpen] = useState(false)
  // Ticks only while a timed hide waits to end.
  const now = useNow(typeof stored?.until === "number")
  const level = data?.level ?? "ok"
  const { isShown, dismissal } = diskWarning(level, stored, now)

  // "Until it clears" ends once there's room, and a timed hide once it's due.
  useEffect(() => {
    if (stored !== null && dismissal === null) setDiskDismissal(null)
  }, [stored, dismissal])

  const volume = data?.volume
  const hasData = volume?.hasData
  const warn = useEffectEvent(() => {
    if (!volume) return
    const where = volume.hasData
      ? "on the disk where rcode keeps your chats"
      : "on the disk with one of your projects"
    showWarning(
      TITLE,
      `${formatBytes(volume.freeBytes)} left ${where}. Agents fail once it’s full.`,
      {
        id: TOAST_ID,
        action: { label: "Free up space", onAction: () => open("storage") },
      }
    )
  })

  // Once when it starts, not each time the free space is read.
  useEffect(() => {
    if (!isShown || hasData === undefined) return
    warn()
    return () => clearError(TOAST_ID)
  }, [isShown, hasData])

  if (!isShown || !volume) return null

  function hide(choice: DiskHide) {
    setOpen(false)
    setDiskDismissal(dismissDisk(choice, Date.now()))
  }

  return (
    <Popover onOpenChange={setOpen} open={isOpen}>
      <Tooltip>
        <TooltipTrigger
          aria-label={TITLE}
          render={
            <PopoverTrigger
              render={
                <FooterButton className="text-warning hover:text-warning aria-expanded:text-warning" />
              }
            />
          }
        >
          <TriangleAlert />
        </TooltipTrigger>
        <TooltipContent side="top">{TITLE}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-72 gap-3" side="top">
        <PopoverHeader>
          <PopoverTitle>{TITLE}</PopoverTitle>
          <PopoverDescription>
            {formatBytes(volume.freeBytes)} left.
          </PopoverDescription>
        </PopoverHeader>
        <Button
          className="self-start"
          onClick={() => {
            setOpen(false)
            open("storage")
          }}
          size="sm"
          variant="outline"
        >
          Free up space
        </Button>
        <Separator />
        <fieldset className="flex flex-col">
          <legend className="text-xs text-muted-foreground">
            Dismiss notice
          </legend>
          <div className="-mx-2 mt-1 flex flex-col">
            {hides.map(({ hide: choice, label, icon: Icon }) => (
              <Button
                className="justify-start"
                key={choice}
                onClick={() => hide(choice)}
                size="sm"
                variant="ghost"
              >
                <Icon aria-hidden="true" />
                {label}
              </Button>
            ))}
          </div>
        </fieldset>
      </PopoverContent>
    </Popover>
  )
}
