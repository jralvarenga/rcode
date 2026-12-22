import { Button } from "@repo/ui/components/button"
import { Package } from "lucide-react"

import { Row } from "@/components/settings/connection/row"
import { ProviderTask } from "@/components/settings/providers/provider-task"
import type { AgentProvider } from "@/lib/agents/providers"
import type { AgentStatus, AgentTask } from "@/models/agents/connection"

interface Props {
  provider: AgentProvider
  status: AgentStatus
  task: AgentTask | undefined
  isBusy: boolean
  onUpdate: () => void
}

const sourceLabels: Record<NonNullable<AgentStatus["source"]>, string> = {
  native: "Installed with the official installer",
  homebrew: "Installed with Homebrew",
  npm: "Installed with npm",
  bun: "Installed with Bun",
  pnpm: "Installed with pnpm",
  app: "Bundled with its desktop app, which updates it",
}

/** The installed version of the CLI, and the way to a newer one. */
export function ProviderVersion({
  provider,
  status,
  task,
  isBusy,
  onUpdate,
}: Props) {
  const { version, latestVersion, updateAvailable, updateCommand } = status
  const source = status.source ? sourceLabels[status.source] : null

  return (
    <Row
      icon={Package}
      title={version ? `${provider.cli} ${version}` : provider.cli}
      description={
        updateAvailable && latestVersion
          ? `${latestVersion} is available`
          : (source ?? "Installed on this Mac")
      }
      action={
        updateCommand && !isBusy ? (
          <Button
            size="sm"
            variant={updateAvailable ? "default" : "outline"}
            aria-label={`Update ${provider.cli}`}
            onClick={onUpdate}
          >
            Update
          </Button>
        ) : null
      }
    >
      {task?.kind === "update" ? (
        <ProviderTask provider={provider} task={task} />
      ) : null}
    </Row>
  )
}
