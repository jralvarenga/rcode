import { lazyPart } from "@/lib/lazy-part"

/** Settings, loaded apart since most launches never open it. */
export const settingsPart = lazyPart(() =>
  import("@/components/settings/settings-dialog").then(
    ({ SettingsDialog }) => SettingsDialog
  )
)

/** Usage, with its chart library. */
export const usagePart = lazyPart(() =>
  import("@/components/usage/usage-dialog").then(
    ({ UsageDialog }) => UsageDialog
  )
)

/** The command palette. Its shortcut works before it's loaded. */
export const palettePart = lazyPart(() =>
  import("@/components/palette/command-palette").then(
    ({ CommandPalette }) => CommandPalette
  )
)
