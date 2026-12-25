import { Link2, Play, SquareArrowRightEnter } from "lucide-react"

import type { Takeover } from "@/models/terminal"

const icons = { attach: Link2, resume: Play, rerun: SquareArrowRightEnter }

/** How a terminal outside comes into rcode. */
export function TakeoverIcon({ kind }: { kind: Takeover }) {
  const Icon = icons[kind]
  return <Icon aria-hidden="true" />
}
