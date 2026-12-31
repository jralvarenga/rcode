import { folderName } from "@/lib/chat/workspaces"
import type { AgentId } from "@/models/chat"
import type {
  ListedTerminal,
  Takeover,
  TerminalServer,
} from "@/models/terminal"

const agents: Record<string, { id: AgentId; name: string }> = {
  claude: { id: "claude", name: "Claude Code" },
  codex: { id: "openai", name: "Codex" },
  grok: { id: "grok", name: "Grok Build" },
  "cursor-agent": { id: "grok", name: "Grok Build" },
  gemini: { id: "gemini", name: "Gemini" },
  opencode: { id: "opencode", name: "OpenCode" },
  copilot: { id: "copilot", name: "GitHub Copilot" },
  pi: { id: "pi", name: "Pi" },
  "kiro-cli": { id: "kiro", name: "Kiro" },
  fx: { id: "fx", name: "fx" },
  muse: { id: "muse", name: "Muse" },
  agy: { id: "antigravity", name: "Antigravity" },
}

function agentOf(command: string | null) {
  const name = command?.trim().split(/\s/)[0]
  return name !== undefined && Object.hasOwn(agents, name)
    ? agents[name]
    : undefined
}

/** The agent whose CLI a command runs, for its icon. */
export function commandAgent(command: string | null): AgentId | undefined {
  return agentOf(command)?.id
}

/** What that agent is called. */
export function commandAgentName(command: string | null): string | undefined {
  return agentOf(command)?.name
}

/** Where a server answers, like `localhost:5173`. */
export function serverAddress({ host, port }: TerminalServer): string {
  const isLocal =
    !host || ["*", "0.0.0.0", "::", "::1", "127.0.0.1"].includes(host)
  const name = isLocal ? "localhost" : host.includes(":") ? `[${host}]` : host
  return `${name}:${port}`
}

type Named = Pick<
  ListedTerminal,
  "command" | "conversation" | "folder" | "shell"
>

/**
 * What a terminal is called: an agent's conversation, the command that runs,
 * or the folder it waits in.
 */
export function terminalName(terminal: Named): string {
  const { command, conversation, folder, shell } = terminal
  return (
    conversation?.title ??
    commandAgentName(command) ??
    command ??
    (folder ? folderName(folder) : (shell ?? "Terminal"))
  )
}

/** Whether that name is a command, which is written in mono. */
export function isNamedAfterCommand({ command, conversation }: Named): boolean {
  return (
    command !== null &&
    !conversation?.title &&
    commandAgentName(command) === undefined
  )
}

/** What rcode calls the app a terminal is in, in a sentence. */
export function appName({ kind, app }: ListedTerminal): string {
  if (kind === "own") return "rcode"
  if (kind === "agent") return commandAgentName(app) ?? app ?? "an agent"
  return app ?? "its app"
}

/** The button that brings a terminal into rcode. */
export const takeoverLabels: Record<Takeover, string> = {
  attach: "Attach here",
  resume: "Continue here",
  rerun: "Move here",
}

/** What that does, before it's pressed. */
export function takeoverHint(kind: Takeover, app: string): string {
  switch (kind) {
    case "attach":
      return `Joins the same session. It stays open in ${app} too.`
    case "resume":
      return `Ends it in ${app} and goes on here with the whole conversation.`
    case "rerun":
      return `Stops it in ${app} and starts it again here.`
  }
}

/**
 * Every server that is up, with its terminal. The ones a browser can open
 * come first.
 */
export function listServers(
  terminals: readonly ListedTerminal[]
): { server: TerminalServer; terminal: ListedTerminal }[] {
  return terminals
    .flatMap((terminal) =>
      terminal.servers.map((server) => ({ server, terminal }))
    )
    .toSorted((a, b) => Number(b.server.isWeb) - Number(a.server.isWeb))
}

export type TerminalSection = {
  key: string
  title: string
  kind: ListedTerminal["kind"]
  /** The app's place, for its icon. */
  appPath: string | null
  terminals: ListedTerminal[]
}

/** The busy ones first: what serves something, then what runs. */
function rank({ servers, command }: ListedTerminal): number {
  if (servers.length > 0) return 0
  return command === null ? 2 : 1
}

/** Puts terminals under where they are open: rcode, its agents, each app. */
export function groupTerminals(
  terminals: readonly ListedTerminal[]
): TerminalSection[] {
  const sections = new Map<string, TerminalSection>()
  for (const terminal of terminals) {
    const { kind, app, appPath } = terminal
    const title =
      kind === "own"
        ? "rcode"
        : kind === "agent"
          ? "Started by agents"
          : (app ?? "Other terminals")
    const key = `${kind}:${kind === "outside" ? title : ""}`
    const section = sections.get(key) ?? {
      key,
      title,
      kind,
      appPath,
      terminals: [],
    }
    section.terminals.push(terminal)
    sections.set(key, section)
  }
  return [...sections.values()].map((section) => ({
    ...section,
    terminals: section.terminals.toSorted((a, b) => rank(a) - rank(b)),
  }))
}

export function countRunning(terminals: readonly ListedTerminal[]): number {
  return terminals.filter(({ command }) => command !== null).length
}

/** The terminals a search finds, by command, place, app or server. */
export function searchTerminals(
  terminals: readonly ListedTerminal[],
  query: string
): ListedTerminal[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return terminals.filter((terminal) => {
    const { command, commandLine, folder, app, servers } = terminal
    const text = [
      terminalName(terminal),
      command,
      commandLine,
      folder,
      app,
      ...servers.flatMap((one) => [one.name, serverAddress(one)]),
    ]
      .join(" ")
      .toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

/** Output from a terminal as a block for a message, fenced so it stays whole. */
export function quoteOutput(text: string): string {
  const lines = text.replace(/[^\S\n]+$/gm, "").replace(/^\n+|\n+$/g, "")
  const longest = Math.max(
    2,
    ...(lines.match(/`+/g) ?? []).map((run) => run.length)
  )
  const fence = "`".repeat(longest + 1)
  return `${fence}\n${lines}\n${fence}\n`
}
