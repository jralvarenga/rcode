// The monogram follows T3 Code's (MIT). See THIRD_PARTY_NOTICES.
import { cn } from "@repo/ui/lib/utils"
import { useState } from "react"

import { useProjectFavicon } from "@/hooks/projects/use-project-favicon"
import { toMonogram } from "@/lib/projects/monogram"
import type { Project } from "@/models/project"

const colors = [
  "text-project-green",
  "text-project-teal",
  "text-project-blue",
  "text-project-violet",
  "text-project-pink",
  "text-project-orange",
  "text-project-amber",
  "text-project-red",
]

interface Props {
  project: Pick<Project, "name" | "folders">
  className?: string
}

/** The favicon in a project's folders, or two letters of its name. */
export function ProjectGlyph({ project, className }: Props) {
  const { data: favicon, isLoading } = useProjectFavicon(project.folders)
  const [failed, setFailed] = useState<string>()
  const glyphClass = cn("size-4 shrink-0", className)

  // Empty while it's looked for, so the letters don't show for a moment.
  if (isLoading) return <span aria-hidden="true" className={glyphClass} />
  if (favicon && favicon !== failed) {
    return (
      <img
        alt=""
        className={cn("rounded-sm object-contain", glyphClass)}
        draggable={false}
        onError={() => setFailed(favicon)}
        src={favicon}
      />
    )
  }
  const letters = toMonogram(project.name)
  return (
    <svg
      aria-hidden="true"
      className={cn(
        "rounded-[25%] bg-current/14 select-none",
        glyphClass,
        pickColor(project.name)
      )}
      viewBox="0 0 16 16"
    >
      <text
        className="fill-current font-mono font-bold"
        fontSize="8.25"
        lengthAdjust="spacingAndGlyphs"
        textAnchor="middle"
        textLength={Array.from(letters).length === 1 ? 6 : 12}
        textRendering="geometricPrecision"
        x="8"
        y="10.8"
      >
        {letters}
      </text>
    </svg>
  )
}

/** Always the same color for a name. */
function pickColor(name: string): string | undefined {
  let sum = 0
  for (const char of name.trim().toLowerCase()) {
    sum = (sum * 31 + (char.codePointAt(0) ?? 0)) % 9973
  }
  return colors[sum % colors.length]
}
