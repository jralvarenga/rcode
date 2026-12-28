import { cn } from "@repo/ui/lib/utils"
import { Globe, Lock, Unplug } from "lucide-react"

import { HostIcon } from "@/components/host-icon"
import {
  ProjectGlyph,
  projectColorClass,
} from "@/components/projects/project-glyph"
import type { HostId } from "@/models/accounts/connection"
import type { Visibility } from "@/models/git"
import type { ProjectIcon } from "@/models/project"

const tile =
  "relative flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-popover shadow-sm ring-1 ring-foreground/10"
const popIn =
  "animate-in duration-200 ease-panel fade-in-0 zoom-in-75 motion-reduce:animate-none"

interface Props {
  icon: ProjectIcon
  host: HostId | undefined
  visibility: Visibility
  /** The commits are on their way. */
  isMoving: boolean
}

/** The project on its way to its host, through a lock when it's private. */
export function PublishRoute({ icon, host, visibility, isMoving }: Props) {
  const Mark = visibility === "private" ? Lock : Globe
  return (
    <div
      aria-hidden="true"
      className="relative flex h-36 shrink-0 items-center justify-center"
    >
      <div className="absolute inset-0 bg-[radial-gradient(circle,currentColor_1px,transparent_1px)] mask-[radial-gradient(ellipse_at_center,black,transparent_70%)] bg-size-[14px_14px] bg-center text-foreground/12" />
      <span className={tile}>
        {icon.kind === "symbol" && (
          <span
            className={cn(
              "absolute inset-0 bg-current opacity-14",
              projectColorClass[icon.color]
            )}
          />
        )}
        <ProjectGlyph
          className={cn(
            "relative size-8",
            icon.kind === "image" ? "rounded-md" : "stroke-[1.75]"
          )}
          icon={icon}
        />
      </span>
      <span className="relative flex w-28 items-center justify-center">
        <svg
          aria-hidden="true"
          className={cn(
            "absolute inset-x-0 h-1 w-full text-muted-foreground/70",
            isMoving &&
              "animate-publish-flow text-foreground motion-reduce:animate-none"
          )}
        >
          <line
            stroke="currentColor"
            strokeDasharray="0 8"
            strokeLinecap="round"
            strokeWidth="2.5"
            x1="12"
            x2="101"
            y1="2"
            y2="2"
          />
        </svg>
        <span className="relative flex size-8 items-center justify-center rounded-full bg-popover text-muted-foreground ring-1 ring-foreground/10">
          <Mark className={cn("size-3.5", popIn)} key={visibility} />
        </span>
      </span>
      <span className={tile}>
        {host ? (
          <HostIcon className={cn("size-8", popIn)} host={host} key={host} />
        ) : (
          <Unplug className="size-6 text-muted-foreground" />
        )}
      </span>
    </div>
  )
}
