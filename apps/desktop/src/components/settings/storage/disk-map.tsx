import { cn } from "@repo/ui/lib/utils"
import type { ReactNode } from "react"

import {
  type DiskCell,
  type DiskLevel,
  diskCells,
  diskLevel,
  formatBytes,
  type Volume,
} from "@/lib/storage/disk"

/** Three rows of 40. */
const CELLS = 120

/** What is left is what matters once it's short, so only that changes. */
const freeClass: Record<DiskLevel, string> = {
  ok: "bg-foreground/10",
  low: "bg-warning",
  full: "bg-destructive",
}

const levelNote: Record<DiskLevel, { text: string; className: string } | null> =
  {
    ok: null,
    low: { text: "Running low", className: "text-warning" },
    full: { text: "Almost full", className: "text-destructive" },
  }

interface Props {
  volume: Volume
  /** The disks' last level, so this agrees with the sidebar warning. */
  previous: DiskLevel
  /** What rcode keeps on it, once it's known. */
  ownBytes: number | undefined
}

/** The disk rcode is on, drawn in blocks: its own, everything else, and free. */
export function DiskMap({ volume, previous, ownBytes }: Props) {
  const { freeBytes, totalBytes } = volume
  const level = diskLevel(previous, volume)
  const note = levelNote[level]
  const otherBytes = Math.max(0, totalBytes - freeBytes - (ownBytes ?? 0))
  const cellClass: Record<DiskCell, string> = {
    own: "bg-usage",
    used: "bg-muted-foreground/60",
    free: freeClass[level],
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between gap-3">
        <p className="flex items-baseline gap-2">
          <span className="text-3xl font-medium tracking-tight tabular-nums">
            {formatBytes(freeBytes)}
          </span>
          <span className="text-muted-foreground">
            free of {formatBytes(totalBytes)}
          </span>
        </p>
        {note && (
          <span className={cn("shrink-0 font-medium", note.className)}>
            {note.text}
          </span>
        )}
      </div>
      {/* The list below says the same in words. */}
      <div
        aria-hidden="true"
        className="grid grid-cols-[repeat(40,minmax(0,1fr))] gap-[3px]"
      >
        {diskCells(volume, ownBytes ?? 0, CELLS).map((cell, index) => (
          <span
            className={cn(
              "aspect-square rounded-[2px] transition-colors duration-300 motion-reduce:transition-none",
              cellClass[cell]
            )}
            // Cells are places on the map, so their order is what they are.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            key={index}
          />
        ))}
      </div>
      <dl className="flex flex-wrap gap-x-6 gap-y-2">
        <Part className={cellClass.own} name="rcode">
          {ownBytes === undefined ? "…" : formatBytes(ownBytes)}
        </Part>
        <Part className={cellClass.used} name="Everything else">
          {formatBytes(otherBytes)}
        </Part>
        <Part className={cellClass.free} name="Free">
          {formatBytes(freeBytes)}
        </Part>
      </dl>
    </div>
  )
}

interface PartProps {
  name: string
  className: string
  children: ReactNode
}

function Part({ name, className, children }: PartProps) {
  return (
    <div className="flex items-center gap-2">
      <dt className="flex items-center gap-2 text-muted-foreground">
        <span
          aria-hidden="true"
          className={cn("size-2.5 rounded-[2px]", className)}
        />
        {name}
      </dt>
      <dd className="font-mono tabular-nums">{children}</dd>
    </div>
  )
}
