import { Button } from "@repo/ui/components/button"
import { UserRound } from "lucide-react"

import { Row } from "@/components/settings/connection/row"
import { ProviderTask } from "@/components/settings/providers/provider-task"
import type { AgentProvider } from "@/lib/agents/providers"
import type { AgentStatus, AgentTask } from "@/models/agents/connection"

interface Props {
  provider: AgentProvider
  status: AgentStatus
  task: AgentTask | undefined
  isBusy: boolean
  onSignIn: () => void
}

/** What a CLI's plan is called when it works with a key instead of one. */
const API_KEY = "API key"

/** Who the CLI is signed in as, and on which plan. */
export function ProviderAccount({
  provider,
  status: { account },
  task,
  isBusy,
  onSignIn,
}: Props) {
  const usesKey = account?.plan === API_KEY

  return (
    <Row
      icon={UserRound}
      title={account?.email ?? (usesKey ? "Uses an API key" : "Signed in")}
      description={
        usesKey ? (
          `${provider.cli} works with a key instead of a sign-in.`
        ) : account?.plan ? (
          <span className="inline-block first-letter:uppercase">
            {account.plan}
          </span>
        ) : (
          `${provider.cli} keeps this sign-in.`
        )
      }
      action={
        isBusy ? null : (
          <Button size="sm" variant="outline" onClick={onSignIn}>
            Sign in again
          </Button>
        )
      }
    >
      {task?.kind === "signIn" ? (
        <ProviderTask provider={provider} task={task} />
      ) : null}
    </Row>
  )
}
