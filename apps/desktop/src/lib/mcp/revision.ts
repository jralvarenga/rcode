let revision = 0

/** Goes up when an agent has to start again to get the MCP servers it should. */
export function mcpRevision(): number {
  return revision
}

/** Has every chat's agent start again with its next message. */
export function noteMcpChange(): void {
  revision += 1
}
