import { cn } from "@repo/ui/lib/utils"
import { Monitor, Moon, Sun } from "lucide-react"

import { useTheme } from "@/components/theme-provider"

const THEMES = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
] as const

/**
 * Compact segmented theme toggle (Light / Dark / System) inside the account
 * menu so switching appearance stays effortless without elongating the menu.
 */
export function ThemeOptions() {
  const { theme, setTheme } = useTheme()

  return (
    <div className="flex items-center justify-between gap-2 px-2.5 py-1">
      <span className="text-xs font-medium text-muted-foreground">Theme</span>
      <fieldset
        aria-label="Theme"
        className="inline-flex items-center gap-0.5 rounded-lg bg-muted p-0.5 ring-1 ring-border/60"
      >
        {THEMES.map(({ value, label, icon: Icon }) => {
          const active = theme === value
          return (
            <button
              key={value}
              type="button"
              aria-pressed={active}
              aria-label={label}
              title={label}
              onClick={() => setTheme(value)}
              className={cn(
                "flex size-6 items-center justify-center rounded-md transition-all duration-150 ease-in-out outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
                active
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Icon className="size-3.5" />
            </button>
          )
        })}
      </fieldset>
    </div>
  )
}
