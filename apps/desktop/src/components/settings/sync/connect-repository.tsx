import { Button } from "@repo/ui/components/button"
import { useState } from "react"

import { ConnectedRepository } from "@/components/settings/sync/connected-repository"
import { RepositoryForm } from "@/components/settings/sync/repository-form"
import { useConnectSettings } from "@/hooks/settings/use-settings-sync"
import { useSettingsSync } from "@/lib/settings/sync"

interface Props {
  onConnected: () => void
}

/** The connected repository, or the field that connects one. */
export function ConnectRepository({ onConnected }: Props) {
  const repository = useSettingsSync((state) => state.repository)
  const lastRepository = useSettingsSync((state) => state.lastRepository)
  const [isChanging, setIsChanging] = useState(false)
  const connect = useConnectSettings()

  if (repository && !isChanging) {
    return (
      <ConnectedRepository
        onChange={() => setIsChanging(true)}
        url={repository}
      />
    )
  }
  return (
    <RepositoryForm
      actions={
        isChanging && (
          <Button
            disabled={connect.isPending}
            onClick={() => setIsChanging(false)}
            type="button"
            variant="ghost"
          >
            Cancel
          </Button>
        )
      }
      detail="Its settings.json replaces your settings here. If it has none, yours are added."
      initial={lastRepository ?? ""}
      isPending={connect.isPending}
      label="Repository"
      onSubmit={(text) =>
        connect.mutate(text, {
          onSuccess: () => {
            setIsChanging(false)
            onConnected()
          },
        })
      }
      placeholder="owner/name or a Git link"
      submitLabel="Connect"
    />
  )
}
