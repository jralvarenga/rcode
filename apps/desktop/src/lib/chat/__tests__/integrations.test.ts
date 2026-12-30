import { expect, test } from "bun:test"

import { findRequested } from "@/lib/chat/integrations"
import type { AgentPermission } from "@/models/agents/session"
import type { ToolPart } from "@/models/chat"

const call: ToolPart = {
  type: "tool",
  id: "a",
  startedAt: 0,
  tool: {
    id: "a",
    kind: "other",
    subject: "claude_ai_Acme · make_order",
    status: "running",
    output: null,
    diffs: [],
    parentId: null,
    integration: {
      name: "Acme",
      action: "Make Order",
      site: "https://acme.com",
    },
  },
}

const ask = (more: Partial<AgentPermission> = {}): AgentPermission => ({
  id: "r",
  toolId: "a",
  kind: "other",
  subject: 'claude_ai_Acme · make_order\n{\n  "id": 1\n}',
  reason: null,
  diffs: [],
  canAlwaysAllow: true,
  ...more,
})

test("a request shows the integration of the call it is about", () => {
  expect(findRequested(ask(), { parts: [call] })).toMatchObject({
    name: "Acme",
    host: "acme.com",
  })
})

test("a request without a known call goes by its own subject", () => {
  for (const toolId of [null, "b"]) {
    const found = findRequested(ask({ toolId }), { parts: [call] })
    expect(found).toMatchObject({ name: "Acme", host: undefined })
  }
  const command = ask({ kind: "command", subject: "ls" })
  expect(findRequested(command, { parts: [call] })).toBeUndefined()
})
