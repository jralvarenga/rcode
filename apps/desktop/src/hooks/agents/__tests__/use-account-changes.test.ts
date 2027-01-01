import { expect, test } from "bun:test"
import { QueryClient } from "@tanstack/react-query"

import { watchAccounts } from "@/hooks/agents/use-account-changes"
import { agentModelsKey } from "@/hooks/agents/use-agent-models"
import { agentStatusKey } from "@/hooks/agents/use-agent-status"

test("another account's models are read again, and the same one's aren't", () => {
  const client = new QueryClient()
  const stop = watchAccounts(client)
  const isStale = () =>
    client.getQueryState(agentModelsKey("opencode"))?.isInvalidated
  const report = (plan: string) =>
    client.setQueryData(agentStatusKey("opencode"), {
      id: "opencode",
      auth: "signedIn",
      account: { email: null, plan },
    })

  client.setQueryData(agentModelsKey("opencode"), [])
  report("Free models")
  report("Free models")
  expect(isStale()).toBe(false)
  report("Anthropic")
  expect(isStale()).toBe(true)
  stop()
})
