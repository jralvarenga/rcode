import { Button } from "@repo/ui/components/button"
import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group"
import { Import, Monitor, Moon, Plus, Sun } from "lucide-react"
import { useId, useState } from "react"

import { ImportThemeDialog } from "@/components/settings/appearance/import-theme-dialog"
import { MascotSetting } from "@/components/settings/appearance/mascot-setting"
import { ThemeCard } from "@/components/settings/appearance/theme-card"
import { ThemeEditor } from "@/components/settings/appearance/theme-editor"
import { SettingRow } from "@/components/settings/worktrees/setting-row"
import { useTheme } from "@/components/theme-provider"
import { useColorThemes } from "@/hooks/appearance/use-color-themes"
import { useCopy } from "@/hooks/use-copy"
import { duplicateTheme, saveColorTheme } from "@/lib/appearance/store"
import { exportTheme } from "@/lib/appearance/themes"
import type { Theme } from "@/lib/theme"

const MODES: { value: Theme; title: string; icon: typeof Sun }[] = [
  { value: "light", title: "Light", icon: Sun },
  { value: "dark", title: "Dark", icon: Moon },
  { value: "system", title: "System", icon: Monitor },
]

/** Settings → Appearance: light or dark, the color theme, and the mascot. */
export function AppearancePage() {
  const id = useId()
  const { theme: mode, setTheme: setMode } = useTheme()
  const { themes, selected } = useColorThemes()
  const [isImporting, setImporting] = useState(false)
  const [, copy] = useCopy()

  return (
    <div className="flex max-w-xl flex-col gap-8">
      <div className="flex flex-col divide-y rounded-xl border px-4">
        <SettingRow
          control={
            <ToggleGroup
              aria-labelledby={`${id}-mode`}
              className="rounded-lg bg-muted/50 p-1"
              deselectable={false}
              onValueChange={([value]) => {
                const next = MODES.find((item) => item.value === value)
                if (next) setMode(next.value)
              }}
              size="sm"
              spacing={1}
              value={[mode]}
            >
              {MODES.map(({ value, title, icon: Icon }) => (
                <ToggleGroupItem
                  className="font-normal text-muted-foreground hover:bg-foreground/5 aria-pressed:bg-foreground/10 aria-pressed:text-foreground"
                  key={value}
                  value={value}
                >
                  <Icon aria-hidden="true" className="size-3.5" />
                  {title}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          }
          detail="System follows your computer’s setting."
          title={<span id={`${id}-mode`}>Mode</span>}
        />
      </div>

      <section className="flex flex-col gap-4">
        <header className="flex items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h3 className="text-base font-medium">Color theme</h3>
            <p className="text-muted-foreground">
              Each one has a light and a dark side.
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              onClick={() => setImporting(true)}
              size="sm"
              variant="outline"
            >
              <Import aria-hidden="true" />
              Import
            </Button>
            <Button
              onClick={() => duplicateTheme(selected)}
              size="sm"
              variant="outline"
            >
              <Plus aria-hidden="true" />
              New theme
            </Button>
          </div>
        </header>
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {themes.map((theme) => (
            <ThemeCard
              isSelected={theme.id === selected.id}
              key={theme.id}
              onDuplicate={() => duplicateTheme(theme)}
              onExport={() => copy(exportTheme(theme))}
              onSelect={() => saveColorTheme(theme.id)}
              theme={theme}
            />
          ))}
        </ul>
        {selected.isBuiltIn ? null : (
          <ThemeEditor key={selected.id} theme={selected} />
        )}
      </section>

      <MascotSetting />

      <ImportThemeDialog onOpenChange={setImporting} open={isImporting} />
    </div>
  )
}
