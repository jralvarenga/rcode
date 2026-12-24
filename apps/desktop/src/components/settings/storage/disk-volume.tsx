import { Progress } from "@repo/ui/components/progress"
import { cn } from "@repo/ui/lib/utils"

import {
  type DiskLevel,
  diskLevel,
  formatBytes,
  type Volume,
} from "@/lib/storage/disk"

const barClass: Record<DiskLevel, string> = {
  ok: "*:data-[slot=progress-track]:*:bg-usage",
  low: "*:data-[slot=progress-track]:*:bg-warning",
  full: "*:data-[slot=progress-track]:*:bg-destructive",
}

const textClass: Record<DiskLevel, string> = {
  ok: "text-muted-foreground",
  low: "text-warning",
  full: "text-destructive",
}

/** One disk: what is free, and a bar of what is used. */
export function DiskVolume({
  volume,
  previous,
}: {
  volume: Volume
  /** The disks' last level, so this row agrees with the sidebar warning. */
  previous: DiskLevel
}) {
  const { freeBytes, totalBytes, hasData } = volume
  const level = diskLevel(previous, volume)
  const used = ((totalBytes - freeBytes) / totalBytes) * 100
  const name = hasData
    ? "Where rcode keeps your chats"
    : "Projects on another disk"

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="truncate">{name}</span>
        <span
          className={cn(
            "shrink-0 font-mono text-sm tabular-nums",
            textClass[level]
          )}
        >
          {formatBytes(freeBytes)} free of {formatBytes(totalBytes)}
        </span>
      </div>
      <Progress
        aria-label={`${name}: ${Math.round(used)}% used`}
        className={barClass[level]}
        value={used}
      />
    </div>
  )
}
