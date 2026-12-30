import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import { cn } from "@repo/ui/lib/utils"
import { Search } from "lucide-react"
import { useState } from "react"

import { useSettings } from "@/hooks/use-settings"
import { useHost } from "@/lib/host/host"
import { isMacTauri } from "@/lib/platform"
import { searchSettings } from "@/lib/settings/sections"

/** Settings sidebar: a search box over the grouped sections. */
export function SettingsNav() {
  const { section: current, open } = useSettings()
  const [query, setQuery] = useState("")
  const computer = useHost((state) => state.computer)
  const groups = searchSettings(query, isMacTauri && !computer)

  return (
    <nav
      aria-label="Settings"
      className="flex w-52 shrink-0 flex-col border-r bg-muted/40 max-sm:w-full max-sm:border-r-0 max-sm:border-b max-sm:pr-12"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3 scheme-light max-sm:flex-row max-sm:gap-0.5 max-sm:overflow-x-auto max-sm:scroll-fade-x max-sm:p-2 sm:scroll-fade dark:scheme-dark">
        <InputGroup className="h-8 shrink-0 bg-background max-sm:hidden">
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="Search settings"
            autoComplete="off"
            className="text-sm md:text-sm"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              const first = groups[0]?.sections[0]
              if (event.key === "Enter" && query.trim() && first) open(first.id)
            }}
            placeholder="Search settings"
            spellCheck={false}
            value={query}
          />
        </InputGroup>
        {groups.map((group) => (
          <div
            key={group.label ?? "app"}
            className="flex flex-col gap-0.5 max-sm:flex-row"
          >
            {group.label ? (
              <h3 className="px-2 pb-1 text-sm text-muted-foreground max-sm:hidden">
                {group.label}
              </h3>
            ) : null}
            {group.sections.map(({ id, title, icon: Icon }) => {
              const isCurrent = id === current
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={isCurrent ? "page" : undefined}
                  onClick={() => open(id)}
                  className={cn(
                    "flex h-8 items-center gap-2 rounded-lg px-2 text-left text-sm whitespace-nowrap transition-colors duration-100 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none [&_svg]:size-4 [&_svg]:shrink-0",
                    isCurrent
                      ? "bg-sidebar-accent font-medium text-foreground"
                      : "text-foreground/80 hover:bg-sidebar-accent/60 [&_svg]:text-muted-foreground"
                  )}
                >
                  <Icon aria-hidden="true" />
                  {title}
                </button>
              )
            })}
          </div>
        ))}
        {groups.length === 0 ? (
          <p role="status" className="px-2 text-sm text-muted-foreground">
            No settings match “{query.trim()}”.
          </p>
        ) : null}
      </div>
    </nav>
  )
}
