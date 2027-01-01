// Runs inside Pi, which starts tools without asking (FR-AG-4). Every call is
// put to rcode first, and only an explicit "allow" lets it run. It also gives
// Pi rcode's tools and the MCP servers of Settings.
export default function rcode(pi) {
  // Pi's own commands inherit its environment, so the secrets leave it here.
  const servers = JSON.parse(process.env.RCODE_PI_SERVERS || "[]")
  delete process.env.RCODE_PI_SERVERS
  delete process.env.RCODE_TOOLS_TOKEN

  for (const { name, config } of servers) {
    try {
      pi.registerMcpServer(name, config)
    } catch {
      // Pi keeps its own server of the same name, or can't take this one.
    }
  }

  pi.on("tool_call", async (event, ctx) => {
    const call = JSON.stringify({
      rcode: "tool_call",
      id: event.toolCallId,
      name: event.toolName,
      input: event.input,
    })
    let answer
    try {
      answer = await ctx.ui.select(call, ["allow", "deny"])
    } catch {
      // Without an answer nothing runs.
    }
    if (answer !== "allow") {
      return { block: true, reason: "The person didn't allow this." }
    }
  })
}
