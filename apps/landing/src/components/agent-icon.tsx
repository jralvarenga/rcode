import { cn } from "@repo/ui/lib/utils"

import { type AgentId, findAgent } from "@/lib/agents"

interface Props {
  agent: AgentId
  className?: string
}

/** An agent's mark. Monochrome ones take the text's color. */
export function AgentIcon({ agent, className }: Props) {
  const { icon, isMonochrome } = findAgent(agent)
  if (isMonochrome)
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
  return (
    <img
      alt=""
      className={cn("size-4 shrink-0 object-contain", className)}
      height={16}
      src={icon}
      width={16}
    />
  )
}
