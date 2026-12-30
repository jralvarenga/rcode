// The monogram follows T3 Code's (MIT). See THIRD_PARTY_NOTICES.
import { cn } from "@repo/ui/lib/utils"
import { useState } from "react"

import { useProjectIcon } from "@/hooks/projects/use-project-icon"
import { getBrandPath, getSymbol } from "@/lib/projects/icons"
import { pickColor, toMonogram } from "@/lib/projects/monogram"
import type { Project, ProjectColor } from "@/models/project"

export const projectColorClass: Record<ProjectColor, string> = {
  gray: "text-project-gray",
  green: "text-project-green",
  teal: "text-project-teal",
  blue: "text-project-blue",
  violet: "text-project-violet",
  pink: "text-project-pink",
  orange: "text-project-orange",
  amber: "text-project-amber",
  red: "text-project-red",
}

interface Props {
  /** One without folders here shows the image that was saved with it. */
  project: Pick<Project, "name" | "folders"> & Partial<Pick<Project, "icon">>
  className?: string
}

/** The icon in a project's folders, or two letters of its name. */
export function ProjectGlyph({ project, className }: Props) {
  const { icon, isLoading } = useProjectIcon(project)
  const [failed, setFailed] = useState<string>()
  const glyphClass = cn("size-4 shrink-0", className)

  // Empty while it's looked for, so the letters don't show for a moment.
  if (isLoading) return <span aria-hidden="true" className={glyphClass} />
  if (icon?.kind === "symbol") {
    return (
      <IconMark
        className={cn(glyphClass, projectColorClass[icon.color])}
        name={icon.name}
      />
    )
  }
  if (icon && icon.url !== failed) {
    return (
      <img
        alt=""
        className={cn("rounded-sm object-contain", glyphClass)}
        draggable={false}
        onError={() => setFailed(icon.url)}
        src={icon.url}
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
        projectColorClass[pickColor(project.name)]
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

interface MarkProps {
  name: string
  className?: string
}

/** An icon of the list in the current text color. */
function IconMark({ name, className }: MarkProps) {
  const brand = getBrandPath(name)
  if (brand) {
    return (
      <svg
        aria-hidden="true"
        className={className}
        fill="currentColor"
        viewBox="0 0 24 24"
      >
        <path d={brand} />
      </svg>
    )
  }
  const Icon = getSymbol(name)
  return <Icon aria-hidden="true" className={className} />
}
