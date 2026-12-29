import { SidebarMenuButton } from "@repo/ui/components/sidebar"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { cn } from "@repo/ui/lib/utils"
import { Link, useMatchRoute } from "@tanstack/react-router"
import { type CSSProperties, useState } from "react"

import { RunningTerminals } from "@/components/sidebar/running-terminals"
import { WaitingRuns } from "@/components/sidebar/waiting-runs"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { routes } from "@/lib/routes"
import { navEntries } from "@/lib/sidebar-nav"

/** A row's height, and the side of the square it folds into. */
const SIZE = 32
const GAP = 2
/** A narrow sidebar has less room than that for each icon. */
const FOLDED = `min(${SIZE}px, 100% / ${navEntries.length})`
/** How much later each row leaves than the one before. */
const STAGGER_MS = 14

/**
 * The last row leaves first as they fold, along with the space it was in, so
 * none crosses what is under them. They open from the first.
 */
function delay(index: number, isFolded: boolean): string {
  const turn = isFolded ? navEntries.length - 1 - index : index
  return `${turn * STAGGER_MS}ms`
}

const moveClass =
  "transition-[left,top,width,opacity] duration-420 ease-panel motion-reduce:transition-none"

/** Where a row is: under the last one, or beside it once they're folded. */
function place(index: number, isFolded: boolean): CSSProperties {
  return isFolded
    ? {
        left: `calc((100% - ${FOLDED}) * ${index / (navEntries.length - 1)})`,
        top: 0,
        width: FOLDED,
      }
    : { left: 0, top: index * (SIZE + GAP), width: "100%" }
}

interface Props {
  isFolded: boolean
}

/**
 * The app's pages: a row each, or one row of icons once they're folded. They
 * are the same links either way, so each travels from its row to its place in
 * the strip while its name fades, and one pill follows the current page.
 */
export function SidebarNav({ isFolded }: Props) {
  const matchRoute = useMatchRoute()
  const { linkClick, keep } = useTabActions()
  const current = navEntries.findIndex(({ route, hasPages }) =>
    matchRoute({ to: route.path, fuzzy: hasPages })
  )
  // On other pages the pill fades where it was.
  const [pill, setPill] = useState(Math.max(current, 0))
  if (current !== -1 && current !== pill) setPill(current)

  const rows = isFolded ? 1 : navEntries.length
  return (
    <nav
      aria-label="Pages"
      className={cn(
        "shrink-0 px-2 pt-1 transition-[padding] duration-420 ease-panel motion-reduce:transition-none",
        isFolded ? "pb-2.5" : "pb-5"
      )}
    >
      <ul
        className="relative transition-[height] duration-420 ease-panel motion-reduce:transition-none"
        data-folded={isFolded || undefined}
        style={{ height: rows * (SIZE + GAP) - GAP }}
      >
        <li
          aria-hidden="true"
          className={cn(
            "absolute h-8 rounded-lg bg-sidebar-accent",
            moveClass,
            current === -1 && "opacity-0"
          )}
          style={{
            ...place(pill, isFolded),
            transitionDelay: delay(pill, isFolded),
          }}
        />
        {navEntries.map(
          ({ route, icon: Icon, iconClassName, hasPages, tab }, index) => (
            <li
              className={cn("absolute h-8", moveClass)}
              key={route.path}
              style={{
                ...place(index, isFolded),
                transitionDelay: delay(index, isFolded),
              }}
            >
              <Tooltip disabled={!isFolded}>
                <TooltipTrigger
                  render={
                    <SidebarMenuButton
                      className="group/nav-item relative gap-0 rounded-lg text-sidebar-foreground/85 transition-colors duration-100 hover:bg-sidebar-accent/60 active:bg-sidebar-accent/60 motion-reduce:transition-none data-open:hover:bg-sidebar-accent/60 data-active:bg-transparent data-active:hover:bg-transparent"
                      isActive={index === current}
                      render={
                        <Link
                          activeOptions={{ exact: !hasPages }}
                          draggable={false}
                          onClick={tab ? linkClick(tab) : undefined}
                          onDoubleClick={tab ? () => keep(tab) : undefined}
                          to={route.path}
                        />
                      }
                    />
                  }
                >
                  <Icon
                    className={cn(
                      "opacity-85 transition-[opacity,scale] duration-200 ease-panel group-hover/nav-item:opacity-100 group-active/nav-item:scale-90 group-data-active/nav-item:opacity-100 motion-reduce:transition-none",
                      iconClassName
                    )}
                  />
                  <span
                    className={cn(
                      "absolute left-8 whitespace-nowrap transition-[opacity,translate] ease-panel motion-reduce:transition-none",
                      isFolded
                        ? "-translate-x-1.5 opacity-0 duration-150"
                        : "duration-300"
                    )}
                    style={{
                      transitionDelay: isFolded
                        ? "0ms"
                        : `${110 + index * 24}ms`,
                    }}
                  >
                    {route.title}
                  </span>
                  {route.path === routes.workflows.path && (
                    <WaitingRuns isFolded={isFolded} />
                  )}
                  {route.path === routes.terminals.path && (
                    <RunningTerminals isFolded={isFolded} />
                  )}
                </TooltipTrigger>
                <TooltipContent side="bottom">{route.title}</TooltipContent>
              </Tooltip>
            </li>
          )
        )}
      </ul>
    </nav>
  )
}
