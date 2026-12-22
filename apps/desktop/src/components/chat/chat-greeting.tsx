import { cn } from "@repo/ui/lib/utils"
import { useEffect, useState } from "react"

import { pickGreeting, rememberGreeting } from "@/lib/chat/greetings"

interface Props {
  /** Fades out above a composer that has left for the bottom. */
  hidden: boolean
}

/** Titles an empty chat, with a different line on every visit. */
export function ChatGreeting({ hidden }: Props) {
  const [greeting] = useState(pickGreeting)

  useEffect(() => {
    if (!hidden) rememberGreeting(greeting)
  }, [greeting, hidden])

  return (
    <h1
      className={cn(
        "mb-8 text-center font-heading text-4xl font-medium text-balance transition-[opacity,visibility] duration-150 motion-reduce:transition-none",
        hidden && "invisible absolute inset-x-0 bottom-full opacity-0"
      )}
    >
      <span className="block animate-appear motion-reduce:animate-none">
        {greeting}
      </span>
    </h1>
  )
}
