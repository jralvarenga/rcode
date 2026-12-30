import { cn } from "@repo/ui/lib/utils"

import { getBrandPath, getSymbol } from "@/lib/projects/icons"
import type { ProjectColor, ProjectIcon } from "@/models/project"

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
  icon: ProjectIcon
  className?: string
}

/** A project's icon in its color, or the image it took from its files. */
export function ProjectGlyph({ icon, className }: Props) {
  if (icon.kind === "image") {
    return (
      <img
        alt=""
        className={cn("size-4 shrink-0 rounded-sm object-contain", className)}
        draggable={false}
        src={icon.url}
      />
    )
  }
  return (
    <IconMark
      className={cn(
        "size-4 shrink-0",
        projectColorClass[icon.color],
        className
      )}
      name={icon.name}
    />
  )
}

interface MarkProps {
  name: string
  className?: string
}

/** An icon of the list in the current text color. */
export function IconMark({ name, className }: MarkProps) {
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
