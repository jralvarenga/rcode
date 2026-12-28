import { RadioGroup } from "@repo/ui/components/radio-group"
import { isTauri } from "@tauri-apps/api/core"
import { useState } from "react"

import { ConnectRepository } from "@/components/settings/sync/connect-repository"
import { CreateRepository } from "@/components/settings/sync/create-repository"
import { SettingsPreview } from "@/components/settings/sync/settings-preview"
import { SyncOption } from "@/components/settings/sync/sync-option"
import { useHost } from "@/lib/host/host"
import { disconnectSettings, useSettingsSync } from "@/lib/settings/sync"

type Choice = "off" | "connect" | "create"

/** Where this computer's settings live, and which ones they are (FR-UI-3). */
export function SyncPage() {
  const computer = useHost((state) => state.computer)
  const isConnected = useSettingsSync((state) => state.repository !== null)
  // Choosing a way to sync only opens it. It counts once there's a repository.
  const [opened, setOpened] = useState<Exclude<Choice, "off">>()
  const choice: Choice = opened ?? (isConnected ? "connect" : "off")

  function choose(value: unknown): void {
    if (value === "connect" || value === "create") {
      setOpened(value)
      return
    }
    setOpened(undefined)
    if (isConnected) disconnectSettings()
  }

  if (!isTauri()) {
    return (
      <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        Settings sync only works in the desktop app.
      </p>
    )
  }
  if (computer) {
    return (
      <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        This window shows {computer.name}. Its settings sync from rcode there.
      </p>
    )
  }
  return (
    <div className="flex max-w-xl flex-col gap-8">
      <RadioGroup
        aria-label="Settings sync"
        className="gap-0 divide-y overflow-hidden rounded-2xl border bg-card shadow-xs"
        onValueChange={choose}
        value={choice}
      >
        <SyncOption
          description="Your settings stay on this computer."
          isChosen={choice === "off"}
          title="Don’t sync"
          value="off"
        />
        <SyncOption
          description="Use a repository you already have, on any Git host."
          isChosen={choice === "connect"}
          title="Connect a repository"
          value="connect"
        >
          <ConnectRepository onConnected={() => setOpened(undefined)} />
        </SyncOption>
        <SyncOption
          description="Start a private one on GitHub with the settings you have now."
          isChosen={choice === "create"}
          title="Create a repository"
          value="create"
        >
          <CreateRepository
            onCreated={() => {
              if (useSettingsSync.getState().repository) setOpened(undefined)
            }}
          />
        </SyncOption>
      </RadioGroup>
      <SettingsPreview />
    </div>
  )
}
