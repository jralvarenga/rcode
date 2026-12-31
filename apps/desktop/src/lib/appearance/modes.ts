import { type LucideIcon, Monitor, Moon, Sun } from "lucide-react"

import type { Theme } from "@/lib/theme"

/** Light, dark or the system's, for Settings and the sidebar's menu. */
export const MODES: { value: Theme; title: string; icon: LucideIcon }[] = [
  { value: "light", title: "Light", icon: Sun },
  { value: "dark", title: "Dark", icon: Moon },
  { value: "system", title: "System", icon: Monitor },
]
