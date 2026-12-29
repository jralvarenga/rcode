import type { McpServer, McpStatus } from "@/models/mcp"

const SECRET_NAME = /key|token|secret|password|passwd|auth|bearer|credential/i
const REFERENCE = /^\$\{[^}]+\}$/
/** Past this, letters mixed with digits are more likely a key than a name. */
const LONGEST_NAME = 24
const MASK = "••••"

/** A value written in a command, without what could be a credential. */
function maskArgument(argument: string, previous: string | undefined): string {
  if (REFERENCE.test(argument)) return argument
  const isNamed = previous?.startsWith("-") && !previous.includes("=")
  if (isNamed && SECRET_NAME.test(previous ?? "") && !argument.startsWith("-"))
    return MASK
  const [name = "", ...rest] = argument.split("=")
  if (rest.length && SECRET_NAME.test(name)) return `${name}=${MASK}`
  if (URL.canParse(argument) && argument.includes("://")) {
    const { protocol, host } = new URL(argument)
    return `${protocol}//${host}`
  }
  const isKey =
    argument.length > LONGEST_NAME &&
    /\d/.test(argument) &&
    /[a-z]/i.test(argument) &&
    !/[/@\s]/.test(argument)
  return isKey ? MASK : argument
}

/**
 * Says where a server is in one line. Addresses and arguments can hold a
 * credential, so only the host and what looks harmless is shown.
 */
export function describeServer(server: McpServer): string {
  if (server.type === "http") {
    return URL.canParse(server.url) ? new URL(server.url).host : "An address"
  }
  const args = server.args.map((argument, index) =>
    maskArgument(argument, server.args[index - 1])
  )
  return [server.command, ...args].join(" ")
}

type StatusText = {
  text: string
  tone: "good" | "warning" | "quiet"
}

/** What a check of one of rcode's servers found. */
export function describeCheck(status: McpStatus): StatusText {
  switch (status.type) {
    case "connected":
      return { text: "Connected", tone: "good" }
    case "command":
      return { text: "Starts with each chat", tone: "quiet" }
    case "noCommand":
      return { text: "Command not found", tone: "warning" }
    case "needsSignIn":
      return { text: "Needs you to sign in", tone: "warning" }
    case "refused":
      return { text: "Refused the credentials", tone: "warning" }
    case "unreachable":
      return {
        text: status.code
          ? `Answered with error ${status.code}`
          : "Couldn’t be reached",
        tone: "warning",
      }
    case "unreadableKey":
      return { text: "1Password didn’t give its key", tone: "warning" }
    case "missingVariables":
      return {
        text: `${status.names.join(", ")} ${status.names.length === 1 ? "isn’t" : "aren’t"} set`,
        tone: "warning",
      }
  }
}
