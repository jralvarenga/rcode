import { cn } from "@repo/ui/lib/utils"

import antigravity from "@/assets/agents/antigravity.svg"
import claude from "@/assets/agents/claude.png"
import copilot from "@/assets/agents/copilot.svg"
import fx from "@/assets/agents/fx.svg"
import gemini from "@/assets/agents/gemini.png"
import grok from "@/assets/agents/grok.svg"
import kiro from "@/assets/agents/kiro.svg"
import muse from "@/assets/agents/muse.svg"
import openai from "@/assets/agents/openai.png"
import opencode from "@/assets/agents/opencode.svg"
import pi from "@/assets/agents/pi.svg"
import type { AgentId } from "@/models/chat"

const icons = {
  antigravity,
  claude,
  copilot,
  fx,
  gemini,
  grok,
  kiro,
  muse,
  openai,
  opencode,
  pi,
}

/** Marks with a single color, drawn in the text's. */
const monochrome: ReadonlySet<AgentId> = new Set([
  "copilot",
  "fx",
  "grok",
  "openai",
  "opencode",
  "pi",
])

interface Props {
  agent: AgentId
  className?: string
}

/** Renders brand artwork, using the active text color for monochrome agents. */
export function AgentIcon({ agent, className }: Props) {
  const icon = icons[agent]
  if (monochrome.has(agent)) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "size-4 shrink-0 bg-current mask-contain mask-center mask-no-repeat",
          className
        )}
        style={{ maskImage: `url("${icon}")` }}
      />
    )
  }
  return (
    <img
      alt=""
      className={cn("size-4 shrink-0 object-contain", className)}
      draggable={false}
      src={icon}
    />
  )
}
