import { WebLinkIcon } from "@/components/chat/reply/web-link-icon"
import { toolStyles } from "@/lib/chat/activity"
import { describeWebLink } from "@/lib/chat/web-links"
import type { AgentTool } from "@/models/agents/session"

/** What a tool does, or the site it opens, with that site's own icon. */
export function ToolIcon({
  kind,
  subject,
}: Pick<AgentTool, "kind" | "subject">) {
  const { icon: Icon } = toolStyles[kind]
  const web = kind === "web" ? describeWebLink(subject) : undefined
  return web ? <WebLinkIcon favicon={web.favicon} host={web.host} /> : <Icon />
}
