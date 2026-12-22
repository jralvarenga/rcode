import { SidebarMenuItem } from "@repo/ui/components/sidebar"
import { motion, useReducedMotion } from "motion/react"
import type { ReactNode } from "react"

const Item = motion.create(SidebarMenuItem)

const closed = { height: 0, opacity: 0, overflow: "hidden" }
const open = {
  height: "auto",
  opacity: 1,
  // Only clipped while it moves, or it would cut off focus rings.
  transitionEnd: { overflow: "visible" },
}

interface Props {
  children: ReactNode
}

/**
 * A row that opens up its own space when it appears, closes it when it leaves,
 * and slides when the order changes, so the rows around it move along. Its
 * list is an `AnimatePresence`, which keeps what was there from the start
 * still. The space between rows goes on an element inside them, or it would jump.
 */
export function SidebarRow({ children }: Props) {
  const isReduced = useReducedMotion()
  return (
    <Item
      animate={open}
      className="shrink-0"
      exit={closed}
      initial={closed}
      layout="position"
      transition={{
        // `ease-panel`, like the sections around it.
        duration: isReduced ? 0 : 0.25,
        ease: [0.32, 0.72, 0, 1],
      }}
    >
      {children}
    </Item>
  )
}
