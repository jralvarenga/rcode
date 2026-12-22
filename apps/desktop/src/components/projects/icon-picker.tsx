import { Button } from "@repo/ui/components/button"
import { Input } from "@repo/ui/components/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { cn } from "@repo/ui/lib/utils"
import { Pencil, Search } from "lucide-react"
import { type KeyboardEvent, useState } from "react"

import {
  IconMark,
  ProjectGlyph,
  projectColorClass,
} from "@/components/projects/project-glyph"
import type { FoundIcon } from "@/lib/projects/folders"
import { searchIcons } from "@/lib/projects/icons"
import {
  type ProjectColor,
  type ProjectIcon,
  projectColors,
} from "@/models/project"

const cellClass =
  "size-9 rounded-lg p-0 text-inherit hover:text-inherit aria-pressed:bg-muted aria-pressed:ring-1 aria-pressed:ring-foreground/60 dark:aria-pressed:bg-muted [&_svg:not([class*='size-'])]:size-4.5"

interface Props {
  value: ProjectIcon
  /** The images its folders have already, such as a favicon. */
  found: readonly FoundIcon[]
  onChange: (icon: ProjectIcon) => void
}

/** The project's icon as a large tile that opens every icon and color. */
export function IconPicker({ value, found, onChange }: Props) {
  const [query, setQuery] = useState("")
  const [color, setColor] = useState<ProjectColor>(
    value.kind === "symbol" ? value.color : "gray"
  )
  const groups = searchIcons(query)
  const images = found.filter(({ path }) =>
    `${path} favicon project`.toLowerCase().includes(query.trim().toLowerCase())
  )

  function changeColor(next: ProjectColor): void {
    setColor(next)
    const name = value.kind === "symbol" ? value.name : "box"
    onChange({ kind: "symbol", name, color: next })
  }

  return (
    <Popover onOpenChange={(isOpen) => isOpen && setQuery("")}>
      <PopoverTrigger
        render={
          <Button
            aria-label="Change icon"
            className="group/tile relative size-18 rounded-2xl p-0 transition-[scale] duration-200 ease-panel hover:bg-transparent active:scale-97 aria-expanded:bg-transparent motion-reduce:transition-none dark:hover:bg-transparent"
            variant="ghost"
          />
        }
      >
        <span
          className={cn(
            "absolute inset-0 rounded-2xl transition-[color,opacity] duration-200 motion-reduce:transition-none",
            value.kind === "symbol"
              ? cn(
                  projectColorClass[value.color],
                  "bg-current opacity-14 group-hover/tile:opacity-20 group-aria-expanded/tile:opacity-20"
                )
              : "bg-muted opacity-70 group-hover/tile:opacity-100 group-aria-expanded/tile:opacity-100"
          )}
        />
        {/* A new icon pops in, so the choice is seen where it lands. */}
        <span
          className="relative animate-in duration-200 ease-panel fade-in-0 zoom-in-75 motion-reduce:animate-none"
          key={value.kind === "symbol" ? value.name : value.url}
        >
          <ProjectGlyph
            className={cn(
              "size-9",
              value.kind === "image" ? "rounded-md" : "stroke-[1.75]"
            )}
            icon={value}
          />
        </span>
        <span className="absolute -right-1.5 -bottom-1.5 flex size-6 scale-90 items-center justify-center rounded-full bg-popover text-muted-foreground opacity-0 shadow-sm ring-1 ring-border transition-[opacity,scale] duration-150 group-hover/tile:scale-100 group-hover/tile:opacity-100 group-focus-visible/tile:scale-100 group-focus-visible/tile:opacity-100 group-aria-expanded/tile:scale-100 group-aria-expanded/tile:opacity-100 motion-reduce:transition-none">
          <Pencil className="size-3" />
        </span>
      </PopoverTrigger>
      <PopoverContent
        className="w-[22rem] gap-0 rounded-2xl bg-popover/85 p-0"
        sideOffset={10}
      >
        <div className="flex h-[25rem] min-h-0 flex-col">
          <div className="flex shrink-0 items-center gap-2 border-b px-4 py-1.5">
            <Search
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
            <Input
              aria-label="Search icons"
              className="border-0 bg-transparent px-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
              onChange={(event) => setQuery(event.currentTarget.value)}
              placeholder="Search icons…"
              value={query}
            />
          </div>
          <fieldset className="flex shrink-0 justify-between border-b px-4 py-3.5">
            <legend className="sr-only">Color</legend>
            {projectColors.map((name) => (
              <button
                aria-label={name}
                aria-pressed={value.kind === "symbol" && name === value.color}
                className={cn(
                  "relative size-5 rounded-full bg-current outline-none after:absolute after:-inset-2 hover:scale-110 focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:shadow-[0_0_0_2px_var(--popover),0_0_0_3.5px_var(--foreground)] motion-safe:transition-[scale,box-shadow] motion-safe:duration-150",
                  projectColorClass[name]
                )}
                key={name}
                onClick={() => changeColor(name)}
                title={name}
                type="button"
              />
            ))}
          </fieldset>
          <div
            className={cn(
              "no-scrollbar min-h-0 flex-1 scroll-fade overflow-y-auto overscroll-contain px-2 pb-2",
              projectColorClass[color]
            )}
            aria-label="Icons"
            onKeyDown={moveFocus}
            role="toolbar"
          >
            {images.length > 0 && (
              <IconGrid title="In your project">
                {images.map(({ path, url }) => (
                  <Button
                    aria-label={path}
                    aria-pressed={value.kind === "image" && value.url === url}
                    className={cellClass}
                    key={path}
                    onClick={() => onChange({ kind: "image", url })}
                    title={path}
                    variant="ghost"
                  >
                    <ProjectGlyph
                      className="size-5"
                      icon={{ kind: "image", url }}
                    />
                  </Button>
                ))}
              </IconGrid>
            )}
            {groups.map(({ title, icons }) => (
              <IconGrid key={title} title={title}>
                {icons.map(({ name, label }) => (
                  <Button
                    aria-label={label}
                    aria-pressed={
                      value.kind === "symbol" && value.name === name
                    }
                    className={cellClass}
                    key={name}
                    onClick={() => onChange({ kind: "symbol", name, color })}
                    title={label}
                    variant="ghost"
                  >
                    <IconMark name={name} />
                  </Button>
                ))}
              </IconGrid>
            ))}
            {!groups.length && !images.length && (
              <p className="px-3 py-10 text-center text-muted-foreground">
                No icons match “{query.trim()}”.
              </p>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

interface GridProps {
  title: string
  children: React.ReactNode
}

function IconGrid({ title, children }: GridProps) {
  return (
    <section aria-label={title}>
      <h3 className="px-2 pt-3 pb-1.5 text-xs font-medium text-muted-foreground">
        {title}
      </h3>
      <div className="grid grid-cols-9">{children}</div>
    </section>
  )
}

/** Moves between icons with the arrow keys, by where they are on screen. */
function moveFocus(event: KeyboardEvent<HTMLElement>): void {
  const from = event.target
  if (!event.key.startsWith("Arrow") || !(from instanceof HTMLButtonElement))
    return
  const buttons = [...event.currentTarget.querySelectorAll("button")]
  const index = buttons.indexOf(from)
  if (index < 0) return
  event.preventDefault()

  const start = from.getBoundingClientRect()
  const isBack = event.key === "ArrowUp" || event.key === "ArrowLeft"
  const ahead = isBack
    ? buttons.slice(0, index).reverse()
    : buttons.slice(index + 1)
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    // The end of a row is where it stops.
    if (ahead[0]?.getBoundingClientRect().top === start.top) ahead[0].focus()
    return
  }
  const row = ahead.find(
    (button) => button.getBoundingClientRect().top !== start.top
  )
  const top = row?.getBoundingClientRect().top
  const [nearest] = ahead
    .map((button) => ({ button, box: button.getBoundingClientRect() }))
    .filter(({ box }) => box.top === top)
    .sort((a, b) => Math.abs(a.box.x - start.x) - Math.abs(b.box.x - start.x))
  nearest?.button.focus()
}
