import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@repo/ui/components/dropdown-menu"
import { Monitor, Moon, Sun } from "lucide-react"

import { useTheme } from "@/components/theme-provider"

const THEMES = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
] as const

/**
 * Theme choices that share the account menu's keyboard navigation.
 */
export function ThemeOptions() {
  const { theme, setTheme } = useTheme()

  return (
    <DropdownMenuRadioGroup
      aria-label="Theme"
      value={theme}
      onValueChange={(next) => {
        const selected = THEMES.find(({ value }) => value === next)
        if (selected) {
          setTheme(selected.value)
        }
      }}
    >
      <div className="px-2.5 py-1 text-xs font-medium text-muted-foreground">
        Theme
      </div>
      {THEMES.map(({ value, label, icon: Icon }) => (
        <DropdownMenuRadioItem key={value} value={value} closeOnSelect={false}>
          <Icon className="size-3.5" />
          {label}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  )
}
