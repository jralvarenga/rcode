import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { useState } from "react"

import { AccountsPage } from "@/components/settings/accounts/accounts-page"
import { AppearancePage } from "@/components/settings/appearance/appearance-page"
import { ArchivedPage } from "@/components/settings/archived/archived-page"
import { BrowserPage } from "@/components/settings/browser/browser-page"
import { DevicesPage } from "@/components/settings/devices/devices-page"
import { GeneralPage } from "@/components/settings/general/general-page"
import { KeyboardPage } from "@/components/settings/keyboard/keyboard-page"
import { McpPage } from "@/components/settings/mcp/mcp-page"
import { ModelsPage } from "@/components/settings/models/models-page"
import { OutsidePage } from "@/components/settings/outside/outside-page"
import { ProvidersPage } from "@/components/settings/providers/providers-page"
import { RemotePage } from "@/components/settings/remote/remote-page"
import { SchedulesPage } from "@/components/settings/schedules/schedules-page"
import { SectionPlaceholder } from "@/components/settings/section-placeholder"
import { SessionImportPage } from "@/components/settings/session-import/session-import-page"
import { SettingsNav } from "@/components/settings/settings-nav"
import { SkillsPage } from "@/components/settings/skills/skills-page"
import { StoragePage } from "@/components/settings/storage/storage-page"
import { SyncPage } from "@/components/settings/sync/sync-page"
import { WindowCapturePage } from "@/components/settings/window-capture/window-capture-page"
import { WorktreesPage } from "@/components/settings/worktrees/worktrees-page"
import { useSettings } from "@/hooks/use-settings"
import { useHost } from "@/lib/host/host"
import { isMacTauri } from "@/lib/platform"
import {
  type SettingsSectionId,
  settingsSection,
} from "@/lib/settings/sections"

/**
 * Settings, over whatever is open so a draft or a running chat stays put:
 * searchable sections on the left, the current one on the right. A phone gets
 * the sections in a row above it.
 */
export function SettingsDialog() {
  const { section: requested, close } = useSettings()
  const computer = useHost((state) => state.computer)
  const openSection =
    requested === "windowCapture" && (!isMacTauri || computer)
      ? "general"
      : requested
  const [sectionId, setSectionId] = useState<SettingsSectionId>("general")
  // Keeps the last section on screen while the dialog animates out.
  if (openSection && openSection !== sectionId) setSectionId(openSection)
  const section = settingsSection(sectionId)

  return (
    <Dialog
      open={openSection !== undefined}
      onOpenChange={(next) => {
        if (!next) close()
      }}
    >
      <DialogContent
        initialFocus="content"
        className="flex h-[min(42rem,calc(100svh-4rem))] gap-0 overflow-hidden rounded-2xl bg-background p-0 text-sm max-sm:max-w-[calc(100vw-1rem)] max-sm:flex-col sm:max-w-[min(60rem,calc(100vw-4rem))]"
      >
        <SettingsNav />
        <div
          key={sectionId}
          className="min-w-0 flex-1 scroll-fade overflow-y-auto overscroll-contain px-8 pt-12 pb-10 scheme-light max-sm:px-4 max-sm:pt-6 dark:scheme-dark"
        >
          <header className="mb-6 flex max-w-xl flex-col gap-2">
            <DialogTitle className="text-xl">{section.title}</DialogTitle>
            <DialogDescription>{section.description}</DialogDescription>
          </header>
          {sectionId === "providers" ? (
            <ProvidersPage />
          ) : sectionId === "accounts" ? (
            <AccountsPage />
          ) : sectionId === "general" ? (
            <GeneralPage />
          ) : sectionId === "models" ? (
            <ModelsPage />
          ) : sectionId === "mcp" ? (
            <McpPage />
          ) : sectionId === "schedules" ? (
            <SchedulesPage />
          ) : sectionId === "skills" ? (
            <SkillsPage />
          ) : sectionId === "browser" ? (
            <BrowserPage />
          ) : sectionId === "import" ? (
            <SessionImportPage />
          ) : sectionId === "devices" ? (
            <DevicesPage />
          ) : sectionId === "archived" ? (
            <ArchivedPage />
          ) : sectionId === "worktrees" ? (
            <WorktreesPage />
          ) : sectionId === "storage" ? (
            <StoragePage />
          ) : sectionId === "remote" ? (
            <RemotePage />
          ) : sectionId === "outside" ? (
            <OutsidePage />
          ) : sectionId === "sync" ? (
            <SyncPage />
          ) : sectionId === "appearance" ? (
            <AppearancePage />
          ) : sectionId === "windowCapture" ? (
            <WindowCapturePage />
          ) : sectionId === "keyboard" ? (
            <KeyboardPage />
          ) : (
            <SectionPlaceholder />
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
