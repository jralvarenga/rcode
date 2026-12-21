import antigravity from "@/assets/agents/antigravity.png"
import claude from "@/assets/agents/claude.png"
import cursor from "@/assets/agents/cursor.png"
import gemini from "@/assets/agents/gemini.png"
import grok from "@/assets/agents/grok.png"
import openai from "@/assets/agents/openai.png"
import type { AgentId } from "@/models/chat"

const icons = { antigravity, claude, cursor, gemini, grok, openai }

interface Props {
  agent: AgentId
}

/** Renders brand artwork, using the active text color for monochrome agents. */
export function AgentIcon({ agent }: Props) {
  const icon = icons[agent]
  if (agent === "cursor" || agent === "grok" || agent === "openai") {
    return (
      <span
        aria-hidden="true"
        className="size-4 shrink-0 bg-current mask-contain mask-center mask-no-repeat"
        style={{ maskImage: `url("${icon}")` }}
      />
    )
  }
  return (
    <img
      alt=""
      className="size-4 shrink-0 object-scale-down"
      draggable={false}
      src={icon}
    />
  )
}
