import { expect, test } from "bun:test"

import { keyRevision, noteKeyChange } from "@/lib/agents/key-revision"
import { agentProviders } from "@/lib/agents/providers"
import { agentNames } from "@/lib/chat/options"
import { toAgent, toDriver } from "@/lib/remote/names"
import { agentIdSchema } from "@/models/agents/connection"
import type { AgentId } from "@/models/chat"
import { chatModelSchema } from "@/models/history"

// The revisions are shared with the page that goes on with a session.
Object.assign(globalThis, {
  localStorage: { getItem: () => null, setItem: () => undefined },
})

const ids = Object.keys(agentNames) as AgentId[]

test("every agent is in Settings and survives a restart", () => {
  expect(agentProviders.map(({ id }) => id).toSorted()).toEqual(ids.toSorted())
  expect(agentIdSchema.options.toSorted()).toEqual(ids.toSorted())
  expect(chatModelSchema.shape.agent.options.toSorted()).toEqual(ids.toSorted())
})

test("T3 Code's apps know every agent by a name of its own", () => {
  for (const id of ids) expect(toAgent(toDriver(id))).toBe(id)
})

test("a new key only restarts the agent it's for", () => {
  const before = keyRevision("pi")
  noteKeyChange("opencode")
  expect(keyRevision("pi")).toBe(before)
  noteKeyChange("pi")
  expect(keyRevision("pi")).toBe(before + 1)
})
